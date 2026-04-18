import OpenAI from "openai";
import { NextResponse } from "next/server";

const client = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: "https://api.groq.com/openai/v1",
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const differences = body.differences;

    if (!differences || !Array.isArray(differences) || differences.length === 0) {
      return NextResponse.json(
        { error: "No differences provided." },
        { status: 400 }
      );
    }

    const batchSize = 5;
    const allResults: any[] = [];

    for (let i = 0; i < differences.length; i += batchSize) {
      const batch = differences.slice(i, i + batchSize);

      const prompt = `
You are a legal contract review assistant.

You will receive clause-level differences between two similar contracts.
For each difference, provide a short legal significance analysis.

Return ONLY valid JSON in this exact format:
{
  "results": [
    {
      "clauseLabel": "Clause 4",
      "analysis": "..."
    }
  ]
}

Instructions:
- Focus on legal and commercial significance.
- Say whether the change is material, minor, clarificatory, broadening, narrowing, added obligation, removed protection, or changed risk allocation.
- Keep each analysis to 2-4 sentences.
- Do not include markdown.
- Do not include any text outside the JSON.

Differences:
${JSON.stringify(batch, null, 2)}
`;

      const response = await client.responses.create({
        model: "openai/gpt-oss-20b",
        input: prompt,
      });

      const text = response.output_text ?? "";
      const parsed = JSON.parse(text);

      allResults.push(...(parsed.results || []));
    }

    return NextResponse.json({
      raw: JSON.stringify({ results: allResults }),
    });
  } catch (error) {
    console.error("Analyze route error:", error);
    if (error instanceof Error) {
      console.error("Analyze route message:", error.message);
    }

    return NextResponse.json(
      { error: "Failed to analyze differences." },
      { status: 500 }
    );
  }
}