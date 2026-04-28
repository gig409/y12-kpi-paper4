// Cloudflare Pages Function — POST /api/feedback
// Receives a question + student answer + mark scheme, returns AI feedback.
// Expects an env binding called ANTHROPIC_API_KEY (set as a Cloudflare secret).

export async function onRequestPost({ request, env }) {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
  };

  try {
    if (!env.ANTHROPIC_API_KEY) {
      return new Response(
        JSON.stringify({
          error: "Server is not configured. The ANTHROPIC_API_KEY secret has not been set.",
        }),
        { status: 500, headers: cors }
      );
    }

    const body = await request.json();
    const { questionId, questionText, studentAnswer, markScheme, totalMarks } = body || {};

    if (!questionText || !studentAnswer || !markScheme) {
      return new Response(
        JSON.stringify({ error: "Missing fields. questionText, studentAnswer and markScheme are required." }),
        { status: 400, headers: cors }
      );
    }

    if (studentAnswer.trim().length < 5) {
      return new Response(
        JSON.stringify({
          mark: 0,
          outOf: totalMarks || 0,
          summary: "Your answer is too short to mark. Try writing at least a sentence or two addressing the question.",
          strengths: [],
          improvements: ["Write a fuller response that engages with the question."],
          modelAnswer: null,
        }),
        { status: 200, headers: cors }
      );
    }

    const systemPrompt = `You are an experienced OCR A Level Computer Science teacher providing formative feedback on a Year 12 mock exam answer for the H446 Component 01 specification.

Your job is to:
1. Award a mark out of the total available, justified by the indicative content / mark scheme provided.
2. Identify what the student did well (strengths).
3. Identify what is missing or wrong (improvements).
4. Be encouraging and specific. Quote the student's own words where useful.
5. Use the mark scheme as your authoritative source. Award credit for any valid alternative the mark scheme accepts.

You MUST respond with valid JSON in this exact shape, with no preamble, no Markdown fences, no commentary:

{
  "mark": <integer 0..totalMarks>,
  "outOf": <integer totalMarks>,
  "summary": "<one or two sentences explaining the mark>",
  "strengths": ["<short bullet>", "<short bullet>"],
  "improvements": ["<short bullet>", "<short bullet>"],
  "modelAnswer": "<brief paragraph or null>"
}

Keep each bullet under 25 words. Set "modelAnswer" to null unless the student scored less than half — only then include a short ideal answer for them to learn from.`;

    const userPrompt = `Question (${totalMarks} marks):
${questionText}

Mark scheme / indicative content:
${markScheme}

Student's answer:
${studentAnswer}

Please mark this answer.`;

    const aiResp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }],
      }),
    });

    if (!aiResp.ok) {
      const errText = await aiResp.text();
      return new Response(
        JSON.stringify({
          error: `AI provider returned ${aiResp.status}.`,
          detail: errText.slice(0, 500),
        }),
        { status: 502, headers: cors }
      );
    }

    const data = await aiResp.json();
    const text = (data.content || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();

    // Strip any accidental code fences
    const clean = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");

    let parsed;
    try {
      parsed = JSON.parse(clean);
    } catch (e) {
      return new Response(
        JSON.stringify({
          error: "AI returned malformed JSON.",
          raw: text.slice(0, 500),
        }),
        { status: 502, headers: cors }
      );
    }

    return new Response(JSON.stringify(parsed), { status: 200, headers: cors });
  } catch (e) {
    return new Response(
      JSON.stringify({ error: "Unexpected server error.", detail: String(e).slice(0, 300) }),
      { status: 500, headers: cors }
    );
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
    },
  });
}
