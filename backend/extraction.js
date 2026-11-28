const KNOWN_MEDICINES = [
  "Paracetamol",
  "Metformin",
  "Pantoprazole",
  "Sucralfate",
  "Azithromycin",
  "Cetirizine",
  "Amoxicillin",
  "Ibuprofen",
  "Atorvastatin",
  "Telmisartan",
];

const WORD_NUMBERS = {
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  ten: "10",
  fifteen: "15",
  thirty: "30",
};

function parseDurationDays(text) {
  const numericMatch = text.match(/\b(\d{1,3})\s*(?:days?|tak|naal|din)\b/i);
  if (numericMatch) return numericMatch[1];

  const wordMatch = text.match(
    /\b(one|two|three|four|five|six|seven|ten|fifteen|thirty)\s*(?:days?|tak|naal|din)\b/i
  );
  if (wordMatch) {
    return WORD_NUMBERS[wordMatch[1].toLowerCase()] || "";
  }
  return "";
}

function parseRoutine(text) {
  const lower = text.toLowerCase();
  const morning = /\b(morning|subah|kaalai|beligge)\b/i.test(lower);
  const afternoon = /\b(afternoon|noon|dopahar|madhiyam|madhyahna)\b/i.test(lower);
  const night = /\b(night|bedtime|raat|iravu|ratri)\b/i.test(lower);
  return { morning, afternoon, night };
}

function parseMealTiming(text) {
  const lower = text.toLowerCase();
  if (/\b(after food|after meals?|khane ke baad|saapittathukku apparam|ootada nantara)\b/i.test(lower)) {
    return "after_food";
  }
  if (/\b(before food|before meals?|empty stomach|khane se pehle|saapittathukku mun|ootada modalu)\b/i.test(lower)) {
    return "before_food";
  }
  return "";
}

export function extractOfflineDeterministic(transcript) {
  const text = String(transcript || "").trim();
  const segments = text
    .split(/[,.;]+|\band\b/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const medicines = [];

  for (const medName of KNOWN_MEDICINES) {
    const medRegex = new RegExp(`\\b${medName}\\b`, "i");
    if (!medRegex.test(text)) continue;

    const matchingClause = segments.find((seg) => medRegex.test(seg)) || text;

    const strengthMatch = matchingClause.match(
      new RegExp(`${medName}\\s+(\\d+(?:\\.\\d+)?\\s*(?:mg|ml|mcg|g))`, "i")
    );

    const routine = parseRoutine(matchingClause);
    const mealTiming = parseMealTiming(matchingClause);
    const durationDays = parseDurationDays(matchingClause);

    medicines.push({
      id: `med-${medicines.length + 1}`,
      name: medName,
      strength: strengthMatch ? strengthMatch[1].replace(/\s+/g, " ") : "",
      routine,
      mealTiming,
      durationDays,
    });
  }

  if (medicines.length === 0) {
    medicines.push({
      id: "med-1",
      name: "",
      strength: "",
      routine: parseRoutine(text),
      mealTiming: parseMealTiming(text),
      durationDays: parseDurationDays(text),
    });
  }

  let labTests = { status: "unresolved", value: "" };
  if (/\bcbc\b/i.test(text)) {
    labTests = { status: "entered", value: "CBC blood test tomorrow" };
  } else if (/fasting blood sugar|fbs/i.test(text)) {
    labTests = { status: "entered", value: "Fasting blood sugar test" };
  } else {
    const testMatch = text.match(/\b([a-zA-Z0-9\s-]{2,30}\b(?:blood test|x-ray|scan|ecg|urine test))\b/i);
    if (testMatch) {
      labTests = { status: "entered", value: testMatch[1].trim() };
    }
  }

  let followUp = { status: "unresolved", value: "" };
  if (/review after five days|review after 5 days/i.test(text)) {
    followUp = { status: "entered", value: "Review after 5 days" };
  } else {
    const followMatch = text.match(/\b(review (?:after|in) [a-zA-Z0-9\s]{2,25}|follow[- ]?up [a-zA-Z0-9\s]{2,25})\b/i);
    if (followMatch) {
      followUp = { status: "entered", value: followMatch[1].trim() };
    }
  }

  let generalAdvice = { status: "unresolved", value: "" };
  if (/drink plenty of warm water/i.test(text)) {
    generalAdvice = { status: "entered", value: "Drink plenty of warm water and rest." };
  } else if (/avoid spicy and oily food/i.test(text)) {
    generalAdvice = { status: "entered", value: "Avoid spicy and oily food." };
  }

  return {
    transcript: text,
    medicines,
    labTests,
    followUp,
    generalAdvice,
  };
}

export async function extractWithGroqOrFallback(transcript, apiKey) {
  if (!apiKey || !apiKey.trim()) {
    return {
      source: "offline-demo",
      draft: extractOfflineDeterministic(transcript),
    };
  }

  const systemPrompt = `You are a clinical transcription structurer for Indian outpatient clinics.
Extract ONLY what the doctor explicitly stated in the transcript into strict JSON.
CRITICAL SAFETY RULES:
1. NEVER guess, infer, or auto-complete unstated medicine strengths (e.g. if "Paracetamol" is said without "650 mg", strength MUST be "").
2. NEVER guess unstated morning/afternoon/night schedules, meal timings, durations, lab tests, follow-ups, or advice.
3. Return JSON matching this exact schema:
{
  "medicines": [
    {
      "name": "string or empty",
      "strength": "string or empty",
      "routine": { "morning": boolean, "afternoon": boolean, "night": boolean },
      "mealTiming": "after_food" | "before_food" | "any_time" | "",
      "durationDays": "string digits or empty"
    }
  ],
  "labTests": { "status": "entered" | "unresolved", "value": "string" },
  "followUp": { "status": "entered" | "unresolved", "value": "string" },
  "generalAdvice": { "status": "entered" | "unresolved", "value": "string" }
}`;

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: transcript },
        ],
      }),
    });

    if (!response.ok) {
      throw new Error(`Groq API error ${response.status}`);
    }

    const data = await response.json();
    const parsed = JSON.parse(data.choices[0].message.content);

    const medicines = Array.isArray(parsed.medicines) && parsed.medicines.length > 0
      ? parsed.medicines.map((m, idx) => ({
          id: `med-${idx + 1}`,
          name: String(m.name || "").trim(),
          strength: String(m.strength || "").trim(),
          routine: {
            morning: Boolean(m.routine?.morning),
            afternoon: Boolean(m.routine?.afternoon),
            night: Boolean(m.routine?.night),
          },
          mealTiming: ["after_food", "before_food", "any_time"].includes(m.mealTiming)
            ? m.mealTiming
            : "",
          durationDays: String(m.durationDays || "").replace(/\D/g, ""),
        }))
      : extractOfflineDeterministic(transcript).medicines;

    const normalizeSection = (sec) => {
      const val = String(sec?.value || "").trim();
      return val ? { status: "entered", value: val } : { status: "unresolved", value: "" };
    };

    return {
      source: "groq-live",
      draft: {
        transcript: String(transcript || "").trim(),
        medicines,
        labTests: normalizeSection(parsed.labTests),
        followUp: normalizeSection(parsed.followUp),
        generalAdvice: normalizeSection(parsed.generalAdvice),
      },
    };
  } catch (err) {
    console.warn("Groq extraction fallback triggered:", err.message);
    return {
      source: "offline-fallback",
      draft: extractOfflineDeterministic(transcript),
    };
  }
}