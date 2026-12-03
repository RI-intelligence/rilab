export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, x-access-code",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      // /api/* 경로 접근 시 비밀번호 검증
      if (url.pathname.startsWith("/api/")) {
        const requiredCode = (env.ACCESS_CODE || "").trim();
        const providedCode = (request.headers.get("x-access-code") || "").trim();

        if (requiredCode && providedCode !== requiredCode) {
          return new Response(JSON.stringify({ error: "비밀번호가 올바르지 않습니다." }), {
            status: 401,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }

      if (url.pathname === "/api/verify" && request.method === "POST") {
        return new Response(JSON.stringify({ ok: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (url.pathname === "/api/data" && request.method === "GET") {
        const raw = await env.RILAB_DB.get("rilab_state_v1");
        const data = raw ? JSON.parse(raw) : { cards: [], wrongNotes: [] };
        return new Response(JSON.stringify(data), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (url.pathname === "/api/data" && request.method === "POST") {
        const body = await request.json();
        await env.RILAB_DB.put("rilab_state_v1", JSON.stringify(body));
        return new Response(JSON.stringify({ ok: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (url.pathname === "/api/generate" && request.method === "POST") {
        const { images, textInput, subject } = await request.json();
        const imgCount = Array.isArray(images) ? images.length : 0;

        const systemPrompt = `당신은 대한민국 원자력안전위원회 주관 방사성동위원소취급자일반면허(RI) 국가시험 전문 출제위원입니다.
사용자가 제공한 이론 자료(총 ${imgCount}장의 이미지 및 텍스트)의 전체 분량과 핵심 개념 수를 먼저 파악한 뒤, 이론 양에 비례하여 문항 수를 유동적으로 결정해 출제하세요.

[출제 문항 수 기준]
- 이미지 1장 또는 단일 짧은 개념: 총 3~4문제 (개념확인 + 응용·함정)
- 이미지 2~3장 또는 중간 분량 복합 개념: 총 5~7문제
- 이미지 4장 이상 또는 방대한 이론/공식 다수 포함: 총 8~10문제

[수식 및 단위 표기 규칙 - 매우 중요]
- 수식이나 지수·분수·그리스 문자(α, β, γ, λ, π 등)가 필요한 경우 반드시 인라인 LaTeX($...$) 문법을 정확히 사용하고, 일반 단위(MeV, kg/m³, Bq, Gy, Sv, cm⁻¹ 등)는 깨지지 않게 명확히 표기하세요. (예: $r = 1.2 A^{1/3}\\,\\text{fm}$, $2.31 \\times 10^{17}\\,\\text{kg/m}^3$)
- JSON 문자열 내부에서는 백슬래시를 반드시 이중(\\\\)으로 이스케이프하세요.

반드시 아래 순수 JSON 형식으로만 응답하세요.
{
  "title": "이론의 핵심 주제 제목 (20자 이내)",
  "theorySummary": "첨부된 모든 페이지의 핵심 정의, 공식, 수치 조건을 항목별로 줄바꿈하여 구조화한 요약문",
  "questions": [
    {
      "type": "개념확인 또는 응용·함정",
      "question": "4지선다형 문제 내용",
      "choices": ["보기1", "보기2", "보기3", "보기4"],
      "answerIndex": 0,
      "explanation": "정답 이유 및 오답 보기가 틀린 핵심 근거 해설"
    }
  ]
}`;

        const parts = [{ text: `${systemPrompt}\n\n과목 분류: ${subject || "원자력이론"}\n추가 텍스트/메모: ${textInput || "첨부 이미지 이론 분석"}` }];

        if (Array.isArray(images)) {
          for (const img of images) {
            if (img?.base64) {
              parts.push({
                inline_data: {
                  mime_type: img.mimeType || "image/jpeg",
                  data: img.base64,
                },
              });
            }
          }
        }

        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${env.GEMINI_API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts }],
              generationConfig: {
                temperature: 0.4,
                responseMimeType: "application/json",
              },
            }),
          }
        );

        const geminiData = await geminiRes.json();
        if (!geminiRes.ok) {
          throw new Error(geminiData.error?.message || "Gemini API 호출 실패");
        }

        const rawText = geminiData.candidates[0].content.parts[0].text;
        const parsed = JSON.parse(rawText);

        return new Response(JSON.stringify(parsed), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (url.pathname === "/api/more-questions" && request.method === "POST") {
        const { title, theorySummary, existingQuestions, subject } = await request.json();
        const existingList = (existingQuestions || []).map((q, i) => `${i + 1}. ${q.question}`).join("\n");

        const prompt = `당신은 방사성동위원소취급자일반면허(RI) 출제위원입니다.
아래 이론 요약을 바탕으로, 기존 문제와 겹치지 않는 새로운 4지선다형 문제 3문제를 추가로 출제하세요.
수식이나 지수·그리스 문자는 $...$ LaTeX 문법을 사용하고 JSON 내부 백슬래시는 이중(\\\\)으로 표기하세요.
반드시 순수 JSON 배열 형식으로만 응답하세요.

[이론 제목]: ${title} (${subject})
[이론 요약]: ${theorySummary}
[기존 출제 문제 - 중복 금지]:
${existingList}

응답 JSON 형식:
[
  {
    "type": "추가심화",
    "question": "문제 내용",
    "choices": ["보기1", "보기2", "보기3", "보기4"],
    "answerIndex": 1,
    "explanation": "상세 해설"
  }
]`;

        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${env.GEMINI_API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.6,
                responseMimeType: "application/json",
              },
            }),
          }
        );

        const geminiData = await geminiRes.json();
        if (!geminiRes.ok) {
          throw new Error(geminiData.error?.message || "추가 문제 생성 실패");
        }

        const rawText = geminiData.candidates[0].content.parts[0].text;
        const newQuestions = JSON.parse(rawText);

        return new Response(JSON.stringify({ questions: newQuestions }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  },
};
