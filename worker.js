export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      // 1. 2인 공유 데이터 조회
      if (url.pathname === "/api/data" && request.method === "GET") {
        const raw = await env.RILAB_DB.get("rilab_state_v1");
        const data = raw ? JSON.parse(raw) : { cards: [], wrongNotes: [] };
        return new Response(JSON.stringify(data), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // 2. 2인 공유 데이터 저장
      if (url.pathname === "/api/data" && request.method === "POST") {
        const body = await request.json();
        await env.RILAB_DB.put("rilab_state_v1", JSON.stringify(body));
        return new Response(JSON.stringify({ ok: true }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // 3. 이론 사진(또는 텍스트) 분석 및 신규 문제 출제
      if (url.pathname === "/api/generate" && request.method === "POST") {
        const { imageBase64, mimeType, textInput, subject } = await request.json();

        const systemPrompt = `당신은 대한민국 원자력안전위원회 주관 방사성동위원소취급자일반면허(RI) 국가시험 전문 출제위원입니다.
사용자가 제공한 이론 자료(사진 또는 텍스트)를 분석하여 다음 순수 JSON 형식으로만 응답하세요.

{
  "title": "이론의 핵심 주제 제목 (15자 이내)",
  "theorySummary": "시험에 꼭 나오는 핵심 정의, 공식, 수치 조건을 3~4줄로 명확하게 정리한 요약문",
  "questions": [
    {
      "type": "개념확인",
      "question": "이론의 핵심 조건이나 정의를 묻는 4지선다형 문제",
      "choices": ["보기1", "보기2", "보기3", "보기4"],
      "answerIndex": 0,
      "explanation": "정답 이유와 오답 보기가 틀린 핵심 근거 해설"
    },
    {
      "type": "응용·함정",
      "question": "이론의 공식을 활용한 계산 문제 또는 시험에서 자주 나오는 단위/조건 함정 변형 문제",
      "choices": ["보기1", "보기2", "보기3", "보기4"],
      "answerIndex": 2,
      "explanation": "단계별 풀이 과정 및 함정 포인트 해설"
    }
  ]
}
문항은 개념확인 2문제, 응용·함정 2문제 총 4문제를 출제하세요. 수식은 가독성 좋게 표기하세요.`;

        const parts = [{ text: `${systemPrompt}\n\n과목 분류: ${subject || "원자력이론"}\n추가 텍스트/메모: ${textInput || "첨부 이미지 이론 분석"}` }];

        if (imageBase64) {
          parts.push({
            inline_data: {
              mime_type: mimeType || "image/jpeg",
              data: imageBase64,
            },
          });
        }

        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`,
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

      // 4. 저장된 이론 기반 '추가 문제 발급' (중복 방지)
      if (url.pathname === "/api/more-questions" && request.method === "POST") {
        const { title, theorySummary, existingQuestions, subject } = await request.json();
        const existingList = (existingQuestions || []).map((q, i) => `${i + 1}. ${q.question}`).join("\n");

        const prompt = `당신은 방사성동위원소취급자일반면허(RI) 출제위원입니다.
아래 이론 요약을 바탕으로, 기존에 출제된 문제와 절대 겹치지 않는 새로운 유형의 4지선다형 문제 3문제를 추가로 출제하세요.
수치를 바꾼 계산 문제, 반대 조건을 묻는 문제, 예외 규정을 묻는 심화 문제를 포함하세요.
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
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${env.GEMINI_API_KEY}`,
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
