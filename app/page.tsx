"use client";

import { useState } from "react";
import { diffWords } from "diff";
import { compareContracts } from "@/lib/compareContracts";
import type { DiffRow } from "@/lib/compareContracts";
import { supabase } from "../lib/supabase";

type LlmAnalysisRow = {
  clauseLabel: string;
  analysis: string;
};

export default function Home() {
  const [contractA, setContractA] = useState("");
  const [contractB, setContractB] = useState("");
  const [summary, setSummary] = useState("");
  const [differences, setDifferences] = useState<DiffRow[]>([]);
  const [savedDocuments, setSavedDocuments] = useState<any[]>([]);
  const [documentAId, setDocumentAId] = useState<string | null>(null);
  const [documentBId, setDocumentBId] = useState<string | null>(null);
  const [savedComparisons, setSavedComparisons] = useState<any[]>([]);
  const [openComparisonId, setOpenComparisonId] = useState<string | null>(null);
  const [showSavedDocuments, setShowSavedDocuments] = useState(false);
  const [showPastComparisons, setShowPastComparisons] = useState(false);
  const [llmAnalysis, setLlmAnalysis] = useState<(LlmAnalysisRow | null)[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  function handleCompare() {
    if (!contractA.trim() || !contractB.trim()) {
      setSummary("Please paste text into both contracts before comparing.");
      setDifferences([]);
      setLlmAnalysis([]);
      return;
    }

    const normalizedA = contractA
      .replace(/\r\n/g, "\n")
      .replace(/\t/g, " ")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join("\n");

    const normalizedB = contractB
      .replace(/\r\n/g, "\n")
      .replace(/\t/g, " ")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join("\n");

    const rows = compareContracts(normalizedA, normalizedB);
    const changedRows = rows.filter((row) => row.type !== "equal");

    const nonEmptyLinesA = normalizedA
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0).length;

    const nonEmptyLinesB = normalizedB
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0).length;

    setOpenComparisonId(null);
    setLlmAnalysis([]);

    if (changedRows.length === 0) {
      const summaryText = `The contracts are identical after substance-based clause comparison. Both have ${nonEmptyLinesA} non-empty units.`;
      setSummary(summaryText);
      setDifferences([]);
      return;
    }

    const summaryText = `The contracts are different. Contract A has ${nonEmptyLinesA} non-empty units, Contract B has ${nonEmptyLinesB} non-empty units, and ${changedRows.length} differing matched unit(s) were found.`;

    setSummary(summaryText);
    setDifferences(changedRows);
  }

  async function insertDocumentsToSupabase() {
    const { data, error } = await supabase
      .from("documents")
      .insert([
        {
          title: "Contract A",
          doc_type: "uploaded_contract",
          full_text: contractA,
        },
        {
          title: "Contract B",
          doc_type: "uploaded_contract",
          full_text: contractB,
        },
      ])
      .select();

    console.log("Save data:", data);
    console.log("Save error:", error);

    if (error) {
      throw new Error("Saving documents failed.");
    }

    const contractARow = data?.find((doc) => doc.title === "Contract A");
    const contractBRow = data?.find((doc) => doc.title === "Contract B");

    return {
      documentAId: contractARow?.id ?? null,
      documentBId: contractBRow?.id ?? null,
    };
  }

  async function saveComparisonToSupabase(
    summaryText: string,
    docAId: string,
    docBId: string
  ) {
    const { data, error } = await supabase
      .from("comparisons")
      .insert([
        {
          document_a_id: docAId,
          document_b_id: docBId,
          summary: summaryText,
        },
      ])
      .select();

    console.log("Comparison save data:", data);
    console.log("Comparison save error:", error);

    if (error) {
      throw new Error("Could not save comparison.");
    }

    return data?.[0]?.id ?? null;
  }

  async function saveComparisonResultsToSupabase(
    comparisonId: string,
    rows: DiffRow[]
  ) {
    const payload = rows.map((row, index) => ({
      comparison_id: comparisonId,
      left_clause_label: row.leftClauseLabel,
      right_clause_label: row.rightClauseLabel,
      left_text: row.leftText,
      right_text: row.rightText,
      difference_type: row.type,
      left_line_number: row.leftLineNumber,
      right_line_number: row.rightLineNumber,
      result_order: index + 1,
      llm_analysis: llmAnalysis[index]?.analysis ?? null,
    }));

    if (!payload.length) return;

    const { data, error } = await supabase
      .from("comparison_results")
      .insert(payload)
      .select();

    console.log("Comparison results save data:", data);
    console.log("Comparison results save error:", error);

    if (error) {
      throw new Error("Could not save detailed comparison results.");
    }
  }

  async function saveDocumentsToSupabase() {
    if (!contractA.trim() || !contractB.trim()) {
      alert("Please paste text into both contracts before saving.");
      return;
    }

    if (!summary.trim()) {
      alert("Please compare the contracts before saving.");
      return;
    }

    setIsSaving(true);

    try {
      const insertedDocs = await insertDocumentsToSupabase();

      if (!insertedDocs.documentAId || !insertedDocs.documentBId) {
        throw new Error("Could not retrieve saved document IDs.");
      }

      setDocumentAId(insertedDocs.documentAId);
      setDocumentBId(insertedDocs.documentBId);

      const comparisonId = await saveComparisonToSupabase(
        summary,
        insertedDocs.documentAId,
        insertedDocs.documentBId
      );

      if (!comparisonId) {
        throw new Error("Could not create comparison record.");
      }

      await saveComparisonResultsToSupabase(comparisonId, differences);

      alert("Documents, comparison, and comparison results saved successfully.");

      if (showSavedDocuments) {
        await loadSavedDocuments();
      }

      if (showPastComparisons) {
        await loadSavedComparisons();
      }
    } catch (error) {
      console.error("Save to database flow error:", error);
      alert(
        error instanceof Error
          ? error.message
          : "Could not save to database."
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function loadSavedDocuments() {
    const { data, error } = await supabase
      .from("documents")
      .select("*")
      .order("created_at", { ascending: false });

    console.log("Fetched documents:", data);
    console.log("Fetch error:", error);

    if (error) {
      throw new Error("Could not fetch saved documents.");
    }

    setSavedDocuments(data || []);
  }

  async function fetchSavedDocuments() {
    if (showSavedDocuments) {
      setShowSavedDocuments(false);
      return;
    }

    try {
      await loadSavedDocuments();
      setShowSavedDocuments(true);
    } catch (error) {
      console.error(error);
      alert("Could not fetch saved documents.");
    }
  }

  async function deleteDocument(id: string) {
    const confirmed = window.confirm(
      "Are you sure you want to delete this document?"
    );

    if (!confirmed) return;

    const { error } = await supabase.from("documents").delete().eq("id", id);

    console.log("Delete error:", error);

    if (error) {
      alert("Could not delete document.");
      return;
    }

    alert("Document deleted successfully.");

    if (showSavedDocuments) {
      try {
        await loadSavedDocuments();
      } catch (error) {
        console.error(error);
      }
    }
  }

  async function loadSavedComparisons() {
    const { data, error } = await supabase
      .from("comparisons")
      .select("*")
      .order("created_at", { ascending: false });

    console.log("Fetched comparisons:", data);
    console.log("Fetch comparisons error:", error);

    if (error) {
      throw new Error("Could not fetch saved comparisons.");
    }

    setSavedComparisons(data || []);
  }

  async function fetchSavedComparisons() {
    if (showPastComparisons) {
      setShowPastComparisons(false);
      return;
    }

    try {
      await loadSavedComparisons();
      setShowPastComparisons(true);
    } catch (error) {
      console.error(error);
      alert("Could not fetch saved comparisons.");
    }
  }

  async function openSavedComparison(comparisonId: string, summaryText: string) {
    if (openComparisonId === comparisonId) {
      setOpenComparisonId(null);
      setSummary("");
      setDifferences([]);
      setLlmAnalysis([]);
      return;
    }

    const { data, error } = await supabase
      .from("comparison_results")
      .select("*")
      .eq("comparison_id", comparisonId)
      .order("result_order", { ascending: true });

    console.log("Opened comparison results:", data);
    console.log("Open comparison error:", error);

    if (error) {
      alert("Could not open saved comparison.");
      return;
    }

    const restoredDifferences: DiffRow[] = (data || []).map((row) => ({
      leftClauseLabel: row.left_clause_label,
      rightClauseLabel: row.right_clause_label,
      leftText: row.left_text,
      rightText: row.right_text,
      type: row.difference_type,
      leftLineNumber: row.left_line_number,
      rightLineNumber: row.right_line_number,
    }));

    const restoredLlmAnalysis: (LlmAnalysisRow | null)[] = (data || []).map(
      (row) =>
        row.llm_analysis
          ? {
              clauseLabel:
                row.left_clause_label ||
                row.right_clause_label ||
                "Unnumbered Text",
              analysis: row.llm_analysis,
            }
          : null
    );

    setOpenComparisonId(comparisonId);
    setSummary(summaryText);
    setDifferences(restoredDifferences);
    setLlmAnalysis(restoredLlmAnalysis);
  }

  async function deleteSavedComparison(comparisonId: string) {
    const confirmed = window.confirm(
      "Are you sure you want to delete this past comparison?"
    );

    if (!confirmed) return;

    const { error: resultsError } = await supabase
      .from("comparison_results")
      .delete()
      .eq("comparison_id", comparisonId);

    console.log("Delete comparison results error:", resultsError);

    if (resultsError) {
      alert("Could not delete comparison details.");
      return;
    }

    const { error: comparisonError } = await supabase
      .from("comparisons")
      .delete()
      .eq("id", comparisonId);

    console.log("Delete comparison error:", comparisonError);

    if (comparisonError) {
      alert("Could not delete past comparison.");
      return;
    }

    if (openComparisonId === comparisonId) {
      setOpenComparisonId(null);
      setSummary("");
      setDifferences([]);
      setLlmAnalysis([]);
    }

    alert("Past comparison deleted successfully.");

    if (showPastComparisons) {
      try {
        await loadSavedComparisons();
      } catch (error) {
        console.error(error);
      }
    }
  }

  function loadSavedDocument(target: "A" | "B", text: string) {
    if (target === "A") {
      setContractA(text);
      return;
    }

    setContractB(text);
  }

  async function analyzeDifferences() {
    if (!differences.length) {
      alert("No differences to analyze.");
      return;
    }

    setIsAnalyzing(true);
    setLlmAnalysis([]);

    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ differences }),
      });

      const result = await response.json();

      if (!response.ok) {
        alert(result.error || "Failed to analyze differences.");
        return;
      }

      const parsed = JSON.parse(result.raw);
      setLlmAnalysis(parsed.results || []);
    } catch (error) {
      console.error("Analyze frontend error:", error);
      alert("Could not analyze differences.");
    } finally {
      setIsAnalyzing(false);
    }
  }

  function renderWordDiff(
    leftText: string,
    rightText: string,
    side: "left" | "right"
  ) {
    const parts = diffWords(leftText, rightText);

    return parts.map((part, index) => {
      if (!part.added && !part.removed) {
        return <span key={index}>{part.value}</span>;
      }

      if (side === "left" && part.removed) {
        return (
          <span
            key={index}
            className="underline decoration-red-400 bg-red-950/40"
          >
            {part.value}
          </span>
        );
      }

      if (side === "right" && part.added) {
        return (
          <span
            key={index}
            className="underline decoration-green-400 bg-green-950/40"
          >
            {part.value}
          </span>
        );
      }

      return null;
    });
  }

  function formatLabel(label: string | null, text: string) {
    if (label) {
      if (/^\d/.test(label)) return `Clause ${label}`;
      if (/^\([a-z]\)$/i.test(label) || /^[a-z]\)$/i.test(label)) {
        return `Sub-clause ${label}`;
      }
      return label;
    }

    if (/^DISCLOSING PARTY\b/i.test(text)) return "Signature Block";
    if (/^RECEIVING PARTY\b/i.test(text)) return "Signature Block";
    if (/^Signature\b/i.test(text)) return "Signature Block";
    if (/^Typed or Printed Name\b/i.test(text)) return "Signature Block";
    if (/^IN WITNESS WHEREOF\b/i.test(text)) return "Execution Block";
    if (/agreement$/i.test(text)) return "Heading";

    return "Unnumbered Text";
  }

  function getMatchedLabel(diff: DiffRow) {
    const leftLabel = formatLabel(diff.leftClauseLabel, diff.leftText);
    const rightLabel = formatLabel(diff.rightClauseLabel, diff.rightText);

    if (diff.type === "insert") return rightLabel;
    if (diff.type === "delete") return leftLabel;
    if (leftLabel === rightLabel) return leftLabel;

    return `${leftLabel} ↔ ${rightLabel}`;
  }

  return (
    <main className="min-h-screen bg-black text-white px-8 py-16">
      <div className="max-w-6xl mx-auto">
        <h1 className="text-5xl font-bold mb-4">ClauseMap</h1>
        <p className="text-lg text-gray-300 mb-10">
          Compare two similar contracts, map clause-level differences, and flag
          meaningful legal changes.
        </p>

        <div className="grid gap-6 md:grid-cols-2">
          <div>
            <label className="block text-sm font-medium mb-2">Contract A</label>
            <textarea
              value={contractA}
              onChange={(e) => setContractA(e.target.value)}
              className="w-full h-80 rounded-2xl bg-zinc-900 border border-zinc-800 p-4 text-sm text-white"
              placeholder="Paste the text of Contract A here..."
            />
          </div>

          <div>
            <label className="block text-sm font-medium mb-2">Contract B</label>
            <textarea
              value={contractB}
              onChange={(e) => setContractB(e.target.value)}
              className="w-full h-80 rounded-2xl bg-zinc-900 border border-zinc-800 p-4 text-sm text-white"
              placeholder="Paste the text of Contract B here..."
            />
          </div>
        </div>

        <button
          onClick={handleCompare}
          className="mt-8 rounded-2xl bg-white text-black px-6 py-3 font-semibold hover:bg-gray-200"
        >
          Compare Contracts
        </button>

        <button
          onClick={analyzeDifferences}
          disabled={isAnalyzing || differences.length === 0}
          className="mt-4 ml-4 rounded-2xl bg-amber-600 text-white px-6 py-3 font-semibold hover:bg-amber-500 disabled:opacity-50"
        >
          {isAnalyzing ? "Analyzing... Please wait" : "Analyze Differences"}
        </button>

        <button
          onClick={saveDocumentsToSupabase}
          disabled={isSaving}
          className="mt-4 ml-4 rounded-2xl bg-green-700 text-white px-6 py-3 font-semibold hover:bg-green-600 disabled:opacity-50"
        >
          {isSaving ? "Saving... Please wait" : "Save to Database"}
        </button>

        <button
          onClick={fetchSavedDocuments}
          className="mt-4 ml-4 rounded-2xl bg-blue-700 text-white px-6 py-3 font-semibold hover:bg-blue-600"
        >
          {showSavedDocuments ? "Hide Saved Documents" : "Show Saved Documents"}
        </button>

        <button
          onClick={fetchSavedComparisons}
          className="mt-4 ml-4 rounded-2xl bg-purple-700 text-white px-6 py-3 font-semibold hover:bg-purple-600"
        >
          {showPastComparisons ? "Hide Past Comparisons" : "Show Past Comparisons"}
        </button>

        {differences.length > 0 && (
          <p className="mt-4 text-sm text-zinc-400">
            AI analysis is assistive only and does not constitute legal advice.
          </p>
        )}

        {summary && (
          <div className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="text-xl font-semibold mb-2">Comparison Summary</h2>
            <p className="text-gray-300">{summary}</p>
          </div>
        )}

        {differences.length > 0 && (
          <div className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="text-xl font-semibold mb-4">Differing Clauses</h2>

            <div className="space-y-4">
              {differences.map((diff, index) => (
                <div
                  key={index}
                  className="rounded-xl border border-zinc-800 bg-black p-4"
                >
                  <p className="text-sm font-semibold text-zinc-200 mb-2">
                    {getMatchedLabel(diff)}
                  </p>

                  <p className="text-sm text-zinc-400 mb-2">
                    A: {diff.leftLineNumber ?? "—"} | B:{" "}
                    {diff.rightLineNumber ?? "—"}
                  </p>

                  <p className="text-xs uppercase tracking-wide text-zinc-500 mb-3">
                    {diff.type}
                  </p>

                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <p className="text-sm font-semibold text-zinc-300 mb-1">
                        Contract A
                      </p>
                      <p className="text-sm text-red-300 whitespace-pre-wrap">
                        {diff.type === "replace"
                          ? renderWordDiff(diff.leftText, diff.rightText, "left")
                          : diff.leftText || "[no corresponding clause]"}
                      </p>
                    </div>

                    <div>
                      <p className="text-sm font-semibold text-zinc-300 mb-1">
                        Contract B
                      </p>
                      <p className="text-sm text-green-300 whitespace-pre-wrap">
                        {diff.type === "replace"
                          ? renderWordDiff(diff.leftText, diff.rightText, "right")
                          : diff.rightText || "[no corresponding clause]"}
                      </p>

                      {llmAnalysis[index]?.analysis && (
                        <div className="mt-4 rounded-xl border border-amber-700 bg-amber-950/40 p-4">
                          <p className="text-sm font-semibold text-amber-300 mb-2">
                            LLM Analysis
                          </p>
                          <p className="text-sm text-amber-100 whitespace-pre-wrap">
                            {llmAnalysis[index]?.analysis}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {showSavedDocuments && savedDocuments.length > 0 && (
          <div className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="text-xl font-semibold mb-4">Saved Documents</h2>

            <div className="space-y-4">
              {savedDocuments.map((doc) => (
                <div
                  key={doc.id}
                  className="rounded-xl border border-zinc-800 bg-black p-4"
                >
                  <p className="text-sm font-semibold text-zinc-200">
                    {doc.title}
                  </p>

                  <div className="mt-4">
                    <button
                      onClick={() =>
                        loadSavedDocument(
                          doc.title === "Contract A" ? "A" : "B",
                          doc.full_text
                        )
                      }
                      className="rounded-xl bg-white text-black px-4 py-2 text-sm font-semibold hover:bg-gray-200"
                    >
                      {doc.title === "Contract A"
                        ? "Load into Contract A"
                        : "Load into Contract B"}
                    </button>
                  </div>

                  <button
                    onClick={() => deleteDocument(doc.id)}
                    className="mt-4 rounded-xl bg-red-700 text-white px-4 py-2 text-sm font-semibold hover:bg-red-600"
                  >
                    Delete
                  </button>

                  <p className="text-xs uppercase tracking-wide text-zinc-500 mt-1">
                    {doc.doc_type}
                  </p>

                  <p className="text-xs text-zinc-500 mt-1">
                    {doc.created_at}
                  </p>

                  <p className="text-sm text-zinc-300 mt-3 whitespace-pre-wrap">
                    {doc.full_text?.slice(0, 300)}
                    {doc.full_text?.length > 300 ? "..." : ""}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {showPastComparisons && savedComparisons.length > 0 && (
          <div className="mt-8 rounded-2xl border border-zinc-800 bg-zinc-900 p-5">
            <h2 className="text-xl font-semibold mb-4">Past Comparisons</h2>

            <div className="space-y-4">
              {savedComparisons.map((comparison) => (
                <div
                  key={comparison.id}
                  className="rounded-xl border border-zinc-800 bg-black p-4"
                >
                  <p className="text-sm font-semibold text-zinc-200">
                    Past Comparison
                  </p>

                  <p className="text-xs text-zinc-500 mt-1">
                    {comparison.created_at}
                  </p>

                  <p className="text-sm text-zinc-300 mt-3 whitespace-pre-wrap">
                    {comparison.summary}
                  </p>

                  <div className="mt-4 flex flex-col gap-3">
                    <button
                      onClick={() =>
                        openSavedComparison(comparison.id, comparison.summary)
                      }
                      className="rounded-xl bg-white text-black px-4 py-2 text-sm font-semibold hover:bg-gray-200"
                    >
                      {openComparisonId === comparison.id
                        ? "Hide Comparison"
                        : "Open Comparison"}
                    </button>

                    <button
                      onClick={() => deleteSavedComparison(comparison.id)}
                      className="rounded-xl bg-red-700 text-white px-4 py-2 text-sm font-semibold hover:bg-red-600"
                    >
                      Delete Comparison
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </main>
  );
}