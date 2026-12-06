async function callGemini(apiKey, payload) {
  const models = ["gemini-3.5-flash-lite", "gemini-2.5-flash"];
  let lastErr = "AI 서버 응답 지연";
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (res.ok && data.candidates?.[0]?.content?.parts?.[0]?.text) {
        return data.candidates[0].content.parts[0].text;
      }
      lastErr = data.error?.message || `HTTP ${res.status}`;
      if (res.status === 503 || res.status === 429 || lastErr.includes("high demand")) {
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      break;
    }
  }
  throw new Error(lastErr);
}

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
        const data = raw ? JSON.parse(raw) : { cards: [], wrongNotes: [], solvedLogs: [], mockExams: [] };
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

        const systemPrompt = `당신은 대한민국 원자력안전위원회 주관·한국원자력안전기술원(KINS) 시행 방사성동위원소취급자일반면허(RI) 국가시험 전문 출제위원입니다.
업로드된 이론 자료(총 ${imgCount}장의 이미지 및 텍스트)를 분석하되, 실제 RI 국가시험 기출문제의 출제 형식·난이도·함정 패턴을 그대로 적용하여 실전 기출과 동일한 수준의 4지선다형 문제를 출제하세요.

[실제 RI 기출문제 필수 출제 포맷]
1. 조합형(가·나·다 배열형) 문항 포함: 전체 문항 중 최소 30% 이상은 실제 RI 기출의 대표 유형인 "다음 설명 중 옳은 것을 모두 배열한 것은?" 형태로 출제하고, 문제 지문 안에 줄바꿈으로 '가. ~ / 나. ~ / 다. ~' 보기를 제시한 뒤 선택지를 ["가", "가, 나", "나, 다", "가, 나, 다"] 형태로 구성하세요.
2. 기출 스타일 수치 계산 문항 포함: 이론에 공식·단위·반감기·선량·차폐 관련 내용이 포함된 경우, 실제 RI 기출처럼 구체적인 물리량 수치를 부여해 계산하는 문제를 반드시 출제하세요.
3. 기출 단골 함정 선지 설계:
   - 단위의 크기·차원 혼동 유도 (예: MeV vs keV, Gy vs Sv, cm⁻¹ vs cm²/g, 0.511 MeV vs 1.022 MeV)
   - 인과관계·비례/반비례 반전 (예: 반가층의 선원 세기 독립성, 원자번호 Z 비례 여부, 반감기 반비례 여부)
   - 법령·방호 기준의 수치·기한·주체(원자력안전위원회 vs 한국원자력안전기술원) 바꿔치기
4. 이론 분량 비례 문항 수 결정:
   - 이미지 1장 또는 단일 짧은 개념: 총 3~4문제
   - 이미지 2~3장 또는 중간 분량 복합 개념: 총 5~7문제
   - 이미지 4장 이상 또는 방대한 이론/공식 다수 포함: 총 8~10문제

[출제 오류 방지 자가 검증 - 절대 준수]
- 문항과 보기를 완성한 뒤, 모든 정답 보기와 오답 보기의 물리학적·법령적 사실관계를 반드시 1회 이상 역검수하세요.
- 특히 '질량수에 비례한다', '선원 세기에 비례한다', '일정하다', '무관하다' 같은 단정적·비례 관계 서술은 실제 물리 법칙(예: 결합에너지는 질량수에 단순 비례하지 않고 Fe-56 부근에서 최대 후 완만해짐 등)과 100% 일치하는지 검증하여, 틀린 서술을 옳은 보기로 출제하는 오류가 절대 발생하지 않도록 하세요.
- 계산 문항은 수식을 직접 대입해 산출한 최종 수치와 단위가 정답 선택지와 정확히 일치하는지 검산하세요.

[수식 및 단위 표기 규칙]
- 수식이나 지수·분수·그리스 문자(α, β, γ, λ, π, μ, ρ 등)가 필요한 경우 반드시 인라인 LaTeX($...$) 문법을 정확히 사용하고, JSON 문자열 내부에서는 백슬래시를 반드시 이중(\\\\)으로 이스케이프하세요.

반드시 아래 순수 JSON 형식으로만 응답하세요.
{
  "title": "이론의 핵심 주제 제목 (20자 이내)",
  "theorySummary": "첨부된 모든 페이지의 핵심 정의, 공식, 기출 빈출 수치 조건을 항목별로 줄바꿈하여 구조화한 요약문",
  "questions": [
    {
      "type": "기출유형·조합형 또는 기출유형·계산응용 또는 기출유형·개념함정",
      "question": "실제 RI 기출 스타일의 4지선다형 문제 내용 (가·나·다 보기가 있는 경우 줄바꿈 포함)",
      "choices": ["보기1", "보기2", "보기3", "보기4"],
      "answerIndex": 0,
      "explanation": "기출 출제 포인트, 정답 도출 풀이 과정 및 오답 보기가 틀린 핵심 근거 해설"
    }
  ]
}`;

        const parts = [{ text: `${systemPrompt}\n\n과목 분류: ${subject || "원자력이론"}\n추가 텍스트/기출 참고 메모: ${textInput || "첨부 이미지 이론 및 실제 RI 기출 출제 경향 적용"}` }];

        if (Array.isArray(images)) {
          for (const img of images) {
            if (img?.base64) {
              parts.push({ inline_data: { mime_type: img.mimeType || "image/jpeg", data: img.base64 } });
            }
          }
        }

        const rawText = await callGemini(env.GEMINI_API_KEY, {
          contents: [{ parts }],
          generationConfig: { temperature: 0.25, responseMimeType: "application/json" },
        });
        return new Response(rawText, { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (url.pathname === "/api/solve-problem" && request.method === "POST") {
        const { images, textInput, subject } = await request.json();

        const solvePrompt = `당신은 방사성동위원소취급자일반면허(RI) 국가시험 전문 강사입니다.
사용자가 첨부한 문제 사진(또는 텍스트)에서 문제 본문, 가·나·다 보기, 4지선다 선택지를 정확히 읽어 텍스트로 추출(OCR)한 뒤, 정확한 정답과 상세한 해설을 작성하세요.

[작성 규칙]
1. 문제 텍스트 추출: 사진 속 문제 지문과 수식, 조건, 보기를 빠짐없이 깔끔하게 텍스트로 정리하세요.
2. 수식 및 단위 표기: 수식이나 지수·분수·그리스 문자는 반드시 인라인 LaTeX($...$) 문법을 정확히 사용하고, JSON 문자열 내부에서는 백슬래시를 이중(\\\\)으로 이스케이프하세요.
3. 해설 구성: 정답 번호, 단계별 계산 과정(공식 대입, 단위 환산 포함), 오답 보기가 틀린 이유를 상세히 작성하세요.

반드시 아래 순수 JSON 형식으로만 응답하세요.
{
  "title": "문제의 핵심 출제 개념 제목 (20자 이내)",
  "extractedQuestion": "사진에서 추출한 문제 본문 전체 (가·나·다 보기가 있다면 줄바꿈 포함)",
  "choices": ["보기1", "보기2", "보기3", "보기4"],
  "answerIndex": 0,
  "answerText": "정답 번호 및 핵심 답 (예: ③번 / 1.25 MeV)",
  "explanation": "단계별 상세 풀이 해설 및 핵심 공식·주의사항"
}`;

        const parts = [{ text: `${solvePrompt}\n\n과목 분류: ${subject || "원자력이론"}\n사용자 질문/추가 메모: ${textInput || "첨부된 문제 사진 분석 및 해설 작성"}` }];

        if (Array.isArray(images)) {
          for (const img of images) {
            if (img?.base64) {
              parts.push({ inline_data: { mime_type: img.mimeType || "image/jpeg", data: img.base64 } });
            }
          }
        }

        const rawText = await callGemini(env.GEMINI_API_KEY, {
          contents: [{ parts }],
          generationConfig: { temperature: 0.2, responseMimeType: "application/json" },
        });
        return new Response(rawText, { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (url.pathname === "/api/parse-mock" && request.method === "POST") {
        const { images, subject, startNum } = await request.json();

        const mockPrompt = `당신은 방사성동위원소취급자일반면허(RI) 국가시험 모의고사 디지털화 전문가입니다.
첨부된 모의고사 시험지 사진에서 모든 객관식 문항을 순서대로 빠짐없이 읽어(OCR) CBT 데이터로 변환하세요.

[변환 규칙 - 각 과목별 1~20번 체계]
1. 문항 번호(qNum): 사진에 인쇄된 각 과목별 문항 번호(1~20)를 그대로 숫자로 추출하세요. (인쇄 번호가 안 보일 때만 ${startNum || 1}번부터 순차 부여)
2. 과목 판별(subSubject): 한 사진에 여러 과목이 섞여 있더라도 사진 속 과목 제목이나 문제 내용을 분석하여 반드시 다음 4개 중 하나로 정확히 분류하세요: "원자력이론", "방사선취급기술", "방사선장해방어", "원자력관계법령" (기본 참고 과목: ${subject || "원자력이론"})
3. 정답 및 해설: 사진에 정답 표시가 있으면 따르고, 없으면 RI 전문가로서 물리·법령 사실을 철저히 검수하여 정확한 answerIndex(0~3)와 풀이 해설을 작성하세요.
4. 수식 표기: 수식·지수·그리스 문자는 인라인 LaTeX($...$) 문법을 사용하고 JSON 내부 백슬래시는 이중(\\\\)으로 이스케이프하세요.

반드시 아래 순수 JSON 형식으로만 응답하세요.
{
  "questions": [
    {
      "qNum": 1,
      "subSubject": "원자력이론",
      "question": "문제 본문 (가·나·다 보기가 있는 경우 줄바꿈 포함)",
      "choices": ["보기1", "보기2", "보기3", "보기4"],
      "answerIndex": 0,
      "explanation": "정답 도출 근거 및 오답 해설"
    }
  ]
}`;

        const parts = [{ text: `${mockPrompt}\n\n과목 구분: ${subject || "원자력이론"}` }];

        if (Array.isArray(images)) {
          for (const img of images) {
            if (img?.base64) {
              parts.push({ inline_data: { mime_type: img.mimeType || "image/jpeg", data: img.base64 } });
            }
          }
        }

        const rawText = await callGemini(env.GEMINI_API_KEY, {
          contents: [{ parts }],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
        });
        return new Response(rawText, { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (url.pathname === "/api/apply-answer-key" && request.method === "POST") {
        const { images, existingQuestions } = await request.json();

        const qSummary = Array.isArray(existingQuestions)
          ? existingQuestions.map(q => `[${q.subSubject}] ${q.qNum}번: ${q.question} / 보기: ${(q.choices || []).map((c, i) => `${i + 1}번) ${c}`).join(" | ")}`).join("\n")
          : "";

        const keyPrompt = `당신은 방사성동위원소취급자일반면허(RI) 국가시험 모의고사 정답지·해설지 분석 전문가입니다.
이 시험은 4개 과목별로 각각 1~20번이 부여되어 있습니다. 첨부된 정답표 또는 해설지 사진에서 과목명(subSubject)과 문항 번호(qNum)별 정답 번호를 빠짐없이 추출하세요.

[매우 중요 - 해설 작성 원칙]
1. 답지 사진에 적힌 정답 번호(①~④)가 절대적인 정답입니다. AI가 임의로 다른 번호를 정답이라고 판단하지 마세요.
2. subSubject는 반드시 "원자력이론", "방사선취급기술", "방사선장해방어", "원자력관계법령" 중 하나로 표기하세요.
3. qNum은 각 과목 내 문항 번호(1~20) 숫자입니다.
4. answerIndex는 0부터 시작하는 숫자로 변환하세요. (① 또는 1 → 0, ② 또는 2 → 1, ③ 또는 3 → 2, ④ 또는 4 → 3)
5. explanation 작성(필수):
   - 사진에 해설이 적혀 있으면 사진 속 해설을 그대로 정리하세요.
   - 사진에 정답 번호만 적혀 있다면, 아래 [기존 문항 목록]에서 **답지가 지정한 바로 그 answerIndex 번째 보기(${"{answerIndex + 1}"}번 보기)가 정답이 되는 물리학적·법령적 근거**와 나머지 보기가 틀린 이유를 정확히 서술하세요. (기존의 잘못된 해설은 완전히 무시하고 새로 작성하세요.)
6. 수식·지수·그리스 문자는 인라인 LaTeX($...$) 문법을 사용하고 JSON 내부 백슬래시는 이중(\\\\)으로 이스케이프하세요.

[기존 문항 목록]
${qSummary}

반드시 아래 순수 JSON 형식으로만 응답하세요.
{
  "answers": [
    {
      "subSubject": "원자력이론",
      "qNum": 1,
      "answerIndex": 2,
      "explanation": "답지 기준 정답(③번)이 옳은 근거 및 나머지 오답 보기 해설"
    }
  ]
}`;

        const parts = [{ text: keyPrompt }];
        if (Array.isArray(images)) {
          for (const img of images) {
            if (img?.base64) {
              parts.push({ inline_data: { mime_type: img.mimeType || "image/jpeg", data: img.base64 } });
            }
          }
        }

        const rawText = await callGemini(env.GEMINI_API_KEY, {
          contents: [{ parts }],
          generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
        });
        return new Response(rawText, { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      if (url.pathname === "/api/more-questions" && request.method === "POST") {
        const { title, theorySummary, existingQuestions, subject } = await request.json();
        const existingList = (existingQuestions || []).map((q, i) => `${i + 1}. ${q.question}`).join("\n");

        const prompt = `당신은 방사성동위원소취급자일반면허(RI) 국가시험 출제위원입니다.
아래 이론 요약을 바탕으로 실제 RI 기출문제 패턴(가·나·다 조합형 배열 문제, 공식 대입 계산 응용, 단위·수치 함정 선지 등)을 적용하되, 기존 문제와 겹치지 않는 새로운 4지선다형 문제 3문제를 추가로 출제하세요.
반드시 출제 후 모든 선택지의 물리학적·법령적 사실관계와 계산 결과를 역검수하여 틀린 서술이 정답 보기로 들어가지 않도록 하세요.
수식이나 지수·그리스 문자는 $...$ LaTeX 문법을 사용하고 JSON 내부 백슬래시는 이중(\\\\)으로 표기하세요.
반드시 순수 JSON 배열 형식으로만 응답하세요.

[이론 제목]: ${title} (${subject})
[이론 요약]: ${theorySummary}
[기존 출제 문제 - 중복 금지]:
${existingList}

응답 JSON 형식:
[
  {
    "type": "기출변형·심화",
    "question": "문제 내용",
    "choices": ["보기1", "보기2", "보기3", "보기4"],
    "answerIndex": 1,
    "explanation": "상세 해설"
  }
]`;

        const rawText = await callGemini(env.GEMINI_API_KEY, {
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.35, responseMimeType: "application/json" },
        });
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
