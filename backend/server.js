import express from "express";
import cors from "cors";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { extractWithGroqOrFallback } from "./extraction.js";
import { buildLocalizedBundle } from "./translations.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "15mb" }));

function hashSecret(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

const DEMO_PATIENTS = [
  {
    id: "pt-demo-1",
    alias: "Ramesh K.",
    age: 62,
    gender: "Male",
    visitReason: "Fever & viral body ache (3 days)",
    preferredLang: "ta",
    patientPhone: "+91 90000 00001",
    guardianName: "Karthik R. (Son)",
    guardianPhone: "+91 90000 00002",
  },
  {
    id: "pt-demo-2",
    alias: "Lakshmi S.",
    age: 54,
    gender: "Female",
    visitReason: "Type 2 Diabetes routine follow-up",
    preferredLang: "hi",
    patientPhone: "+91 90000 00003",
    guardianName: "Priya S. (Daughter)",
    guardianPhone: "+91 90000 00004",
  },
  {
    id: "pt-demo-3",
    alias: "Arjun M.",
    age: 28,
    gender: "Male",
    visitReason: "Acidity & upper abdominal discomfort",
    preferredLang: "kn",
    patientPhone: "+91 90000 00005",
    guardianName: "Mohan M. (Father)",
    guardianPhone: "+91 90000 00006",
  },
];

const drafts = new Map();
const approvedPlansByHash = new Map();

app.get("/api/status", (req, res) => {
  const aiConfigured = Boolean(process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim().length > 0);
  const publicBaseUrl = (process.env.PUBLIC_BASE_URL || "").trim();
  res.json({
    aiConfigured,
    mode: aiConfigured ? "live" : "demo",
    publicBaseUrl,
  });
});

app.get("/api/demo-profiles", (req, res) => {
  res.json({ profiles: DEMO_PATIENTS });
});

// Auto-language multilingual audio transcription + clinical structuring
app.post("/api/transcribe", async (req, res) => {
  const { patientId, audioBase64, mimeType, fallbackTranscript, consentConfirmed } = req.body || {};

  if (consentConfirmed !== true) {
    return res.status(400).json({
      error: "Patient/caregiver consent must be confirmed before processing audio.",
    });
  }

  const patient = DEMO_PATIENTS.find((p) => p.id === patientId);
  if (!patient) {
    return res.status(400).json({ error: "Valid simulated patient profile is required." });
  }

  const apiKey = (process.env.GROQ_API_KEY || "").trim();
  let finalTranscript = String(fallbackTranscript || "").trim();
  let transcriptionMode = "browser-bilingual";

  // If GROQ_API_KEY is configured and audio bytes were sent, use Whisper large-v3 auto-detection
  if (apiKey && audioBase64) {
    try {
      const audioBuffer = Buffer.from(audioBase64, "base64");
      const ext = (mimeType || "").includes("ogg") ? "ogg" : "webm";
      const formData = new FormData();
      formData.append(
        "file",
        new Blob([audioBuffer], { type: mimeType || "audio/webm" }),
        `dictation.${ext}`
      );
      formData.append("model", "whisper-large-v3");
      formData.append(
        "prompt",
        "Indian outpatient doctor dictation mixing English, Tamil, Hindi, and Kannada with medicine names like Paracetamol, Metformin, Pantoprazole, Sucralfate."
      );

      const whisperRes = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: formData,
      });

      if (whisperRes.ok) {
        const whisperData = await whisperRes.json();
        if (whisperData.text && whisperData.text.trim()) {
          finalTranscript = whisperData.text.trim();
          transcriptionMode = "groq-whisper-auto";
        }
      }
    } catch (err) {
      console.warn("Whisper transcription fallback to browser transcript:", err.message);
    }
  }

  if (!finalTranscript) {
    return res.status(400).json({
      error: "No speech detected in recording. Please speak clearly or use a sample dictation chip.",
    });
  }

  const { source, draft } = await extractWithGroqOrFallback(finalTranscript, apiKey);

  const draftId = crypto.randomUUID();
  const record = {
    draftId,
    patientId: patient.id,
    patientAlias: patient.alias,
    patientAge: patient.age,
    patientGender: patient.gender,
    consentConfirmed: true,
    createdAt: new Date().toISOString(),
    extractionSource: `${transcriptionMode} + ${source}`,
    ...draft,
  };

  drafts.set(draftId, record);
  res.json({
    transcript: finalTranscript,
    draft: record,
    extractionSource: record.extractionSource,
  });
});

app.post("/api/extract", async (req, res) => {
  const { patientId, transcript, consentConfirmed } = req.body || {};

  if (consentConfirmed !== true) {
    return res.status(400).json({
      error: "Patient/caregiver consent must be confirmed before processing dictation.",
    });
  }

  const patient = DEMO_PATIENTS.find((p) => p.id === patientId);
  if (!patient) {
    return res.status(400).json({ error: "Valid simulated patient profile is required." });
  }

  if (!transcript || !String(transcript).trim()) {
    return res.status(400).json({ error: "Dictation transcript cannot be empty." });
  }

  const { source, draft } = await extractWithGroqOrFallback(
    transcript,
    process.env.GROQ_API_KEY
  );

  const draftId = crypto.randomUUID();
  const record = {
    draftId,
    patientId: patient.id,
    patientAlias: patient.alias,
    patientAge: patient.age,
    patientGender: patient.gender,
    consentConfirmed: true,
    createdAt: new Date().toISOString(),
    extractionSource: source,
    ...draft,
  };

  drafts.set(draftId, record);
  res.json({ draft: record, extractionSource: source });
});

app.post("/api/plans/:draftId/approve", (req, res) => {
  const { draftId } = req.params;
  const existingDraft = drafts.get(draftId);

  if (!existingDraft) {
    return res.status(404).json({ error: "Draft care plan not found." });
  }

  const {
    consentConfirmed,
    medicines,
    labTests,
    followUp,
    generalAdvice,
  } = req.body || {};

  if (consentConfirmed !== true || existingDraft.consentConfirmed !== true) {
    return res.status(400).json({
      error: "Clinician cannot approve a care plan without confirmed patient/caregiver consent.",
    });
  }

  if (!Array.isArray(medicines) || medicines.length === 0) {
    return res.status(400).json({
      error: "At least one verified medicine entry is required before approval.",
    });
  }

  for (let i = 0; i < medicines.length; i++) {
    const m = medicines[i];
    if (!m.name || !String(m.name).trim()) {
      return res.status(400).json({ error: `Medicine #${i + 1}: Medicine name is required.` });
    }
    if (!m.strength || !String(m.strength).trim()) {
      return res.status(400).json({
        error: `Medicine #${i + 1} (${m.name}): Strength/dosage must be explicitly verified.`,
      });
    }
    const hasRoutine = Boolean(m.routine?.morning || m.routine?.afternoon || m.routine?.night);
    if (!hasRoutine) {
      return res.status(400).json({
        error: `Medicine #${i + 1} (${m.name}): Select at least one routine time (Morning, Afternoon, or Night).`,
      });
    }
    if (!["after_food", "before_food", "any_time"].includes(m.mealTiming)) {
      return res.status(400).json({
        error: `Medicine #${i + 1} (${m.name}): Meal timing must be explicitly selected.`,
      });
    }
    if (!m.durationDays || !String(m.durationDays).trim() || Number(m.durationDays) <= 0) {
      return res.status(400).json({
        error: `Medicine #${i + 1} (${m.name}): Duration in days is required.`,
      });
    }
  }

  const validateSection = (section, allowedEmptyStatus, label) => {
    if (!section || !section.status) {
      return `${label} status is unresolved.`;
    }
    if (section.status === "entered") {
      if (!section.value || !String(section.value).trim()) {
        return `${label} is marked entered but has no text.`;
      }
      return null;
    }
    if (section.status === allowedEmptyStatus) {
      return null;
    }
    return `${label} must be entered or explicitly marked as ${allowedEmptyStatus.replace("_", " ")}.`;
  };

  const sectionError =
    validateSection(labTests, "not_prescribed", "Lab Tests") ||
    validateSection(followUp, "not_applicable", "Follow-Up Visit") ||
    validateSection(generalAdvice, "not_applicable", "General Advice");

  if (sectionError) {
    return res.status(400).json({ error: sectionError });
  }

  const sanitizedPlan = {
    patientAlias: existingDraft.patientAlias,
    patientAge: existingDraft.patientAge,
    patientGender: existingDraft.patientGender,
    approvedAt: new Date().toISOString(),
    medicines: medicines.map((m, idx) => ({
      id: `med-${idx + 1}`,
      name: String(m.name).trim(),
      strength: String(m.strength).trim(),
      routine: {
        morning: Boolean(m.routine.morning),
        afternoon: Boolean(m.routine.afternoon),
        night: Boolean(m.routine.night),
      },
      mealTiming: m.mealTiming,
      durationDays: String(m.durationDays).trim(),
    })),
    labTests: {
      status: labTests.status,
      value: labTests.status === "entered" ? String(labTests.value).trim() : "",
    },
    followUp: {
      status: followUp.status,
      value: followUp.status === "entered" ? String(followUp.value).trim() : "",
    },
    generalAdvice: {
      status: generalAdvice.status,
      value: generalAdvice.status === "entered" ? String(generalAdvice.value).trim() : "",
    },
  };

  const rawToken = crypto.randomBytes(24).toString("hex");
  const revokeSecret = crypto.randomBytes(16).toString("hex");
  const tokenHash = hashSecret(rawToken);
  const revokeSecretHash = hashSecret(revokeSecret);
  const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;

  const localizedBundle = buildLocalizedBundle(sanitizedPlan);

  approvedPlansByHash.set(tokenHash, {
    tokenHash,
    revokeSecretHash,
    approved: true,
    revoked: false,
    expiresAt,
    plan: sanitizedPlan,
    localizedBundle,
  });

  res.json({
    planToken: rawToken,
    revokeSecret,
    expiresAt,
    approvedAt: sanitizedPlan.approvedAt,
  });
});

app.get("/api/plans/:token", (req, res) => {
  const rawToken = req.params.token;
  if (!rawToken || rawToken.length < 16) {
    return res.status(404).json({ error: "Care plan link is invalid." });
  }

  const incomingHash = hashSecret(rawToken);
  const record = approvedPlansByHash.get(incomingHash);

  if (!record || !record.approved) {
    return res.status(404).json({ error: "Care plan not found or not approved." });
  }

  if (record.revoked || Date.now() > record.expiresAt) {
    return res.status(410).json({
      error: "This care plan link has expired or been revoked by the clinic.",
      revoked: record.revoked,
    });
  }

  res.json({
    approvedAt: record.plan.approvedAt,
    expiresAt: record.expiresAt,
    patientAlias: record.plan.patientAlias,
    patientAge: record.plan.patientAge,
    patientGender: record.plan.patientGender,
    localizedBundle: record.localizedBundle,
  });
});

app.post("/api/plans/:token/revoke", (req, res) => {
  const rawToken = req.params.token;
  const providedSecret = req.headers["x-clinician-secret"];

  if (!rawToken || !providedSecret) {
    return res.status(403).json({ error: "Unauthorized revocation request." });
  }

  const incomingHash = hashSecret(rawToken);
  const record = approvedPlansByHash.get(incomingHash);

  if (!record) {
    return res.status(404).json({ error: "Care plan not found." });
  }

  if (hashSecret(providedSecret) !== record.revokeSecretHash) {
    return res.status(403).json({ error: "Invalid clinician revocation credential." });
  }

  record.revoked = true;
  record.revokedAt = new Date().toISOString();

  res.json({ revoked: true, revokedAt: record.revokedAt });
});

const publicDir = path.join(__dirname, "public");
app.use(express.static(publicDir));

app.get("*", (req, res) => {
  if (req.path.startsWith("/api/")) {
    return res.status(404).json({ error: "API route not found." });
  }
  res.sendFile(path.join(publicDir, "index.html"), (err) => {
    if (err) {
      res.status(200).send(
        "CareSay Backend Running. Build frontend into /public or run Vite dev server on port 5173."
      );
    }
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`CareSay server listening on http://0.0.0.0:${PORT}`);
});