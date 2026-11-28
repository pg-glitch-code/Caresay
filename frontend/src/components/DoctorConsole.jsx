import React, { useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  Mic,
  MicOff,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Share2,
  Copy,
  Check,
  ExternalLink,
  QrCode as QrIcon,
  Plus,
  Trash2,
  RotateCcw,
  Ban,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { SAMPLE_DICTATIONS } from "../utils/voiceSamples.js";
import { normalizePhone, formatIndianDisplay } from "../utils/phoneUtils.js";

const REGIONAL_BCP47 = {
  ta: "ta-IN",
  hi: "hi-IN",
  kn: "kn-IN",
  en: "en-IN",
};

export default function DoctorConsole() {
  const [aiStatus, setAiStatus] = useState({ aiConfigured: false, mode: "demo", publicBaseUrl: "" });
  const [profiles, setProfiles] = useState([]);
  const [selectedPatientId, setSelectedPatientId] = useState("pt-demo-1");

  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [speechNotice, setSpeechNotice] = useState("");
  const [isExtracting, setIsExtracting] = useState(false);

  const mediaRecorderRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recognizersRef = useRef([]);
  const liveTranscriptRef = useRef("");

  const [draft, setDraft] = useState(null);
  const [extractionSource, setExtractionSource] = useState("");
  const [isApproving, setIsApproving] = useState(false);
  const [workflowError, setWorkflowError] = useState("");

  const [approvedInfo, setApprovedInfo] = useState(null);
  const [recipientType, setRecipientType] = useState("patient");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [isRecipientConfirmed, setIsRecipientConfirmed] = useState(false);
  const [copyStatus, setCopyStatus] = useState("idle");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [isRevoked, setIsRevoked] = useState(false);
  const [isRevoking, setIsRevoking] = useState(false);
  const manualCopyInputRef = useRef(null);

  const selectedProfile = useMemo(
    () => profiles.find((p) => p.id === selectedPatientId) || null,
    [profiles, selectedPatientId]
  );

  useEffect(() => {
    fetch("/api/status")
      .then((r) => r.json())
      .then((data) => setAiStatus(data))
      .catch(() => setAiStatus({ aiConfigured: false, mode: "demo", publicBaseUrl: "" }));

    fetch("/api/demo-profiles")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.profiles) && data.profiles.length > 0) {
          setProfiles(data.profiles);
          setSelectedPatientId(data.profiles[0].id);
          setRecipientPhone(data.profiles[0].patientPhone);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedProfile) return;
    const nextPhone =
      recipientType === "guardian" ? selectedProfile.guardianPhone : selectedProfile.patientPhone;
    setRecipientPhone(nextPhone);
    setIsRecipientConfirmed(false);
  }, [selectedProfile, recipientType]);

  const configuredVitePublicUrl = (import.meta.env.VITE_PUBLIC_BASE_URL || "").trim();
  const isExplicitPublicBaseConfigured = Boolean(configuredVitePublicUrl);
  const resolvedBaseUrl =
    configuredVitePublicUrl || aiStatus.publicBaseUrl || window.location.origin;

  const carePlanUrl = approvedInfo
    ? `${resolvedBaseUrl.replace(/\/$/, "")}/care/${approvedInfo.planToken}`
    : "";

  useEffect(() => {
    if (!approvedInfo || !carePlanUrl) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(carePlanUrl, {
      width: 220,
      margin: 2,
      color: { dark: "#0f172a", light: "#ffffff" },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(""));
  }, [approvedInfo, carePlanUrl]);

  // Automatic bilingual capture: records audio + runs regional & English recognition simultaneously,
  // then auto-transcribes & auto-structures the care summary when stopped.
  const startAutoMultilingualDictation = async () => {
    setWorkflowError("");
    if (!consentConfirmed) {
      setWorkflowError("Please confirm patient/caregiver consent before starting dictation.");
      return;
    }

    const regionalLang =
      REGIONAL_BCP47[selectedProfile?.preferredLang] || "ta-IN";
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    let stream = null;
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
    } catch {
      setWorkflowError("Microphone access denied. Allow mic permission in browser or use a sample chip.");
      return;
    }

    audioChunksRef.current = [];
    liveTranscriptRef.current = "";
    recognizersRef.current = [];

    if (stream && typeof MediaRecorder !== "undefined") {
      try {
        const recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || "audio/webm" });
          const reader = new FileReader();
          reader.onloadend = async () => {
            const base64 = String(reader.result || "").split(",")[1] || "";
            await submitAudioAndSummarize(base64, blob.type);
          };
          reader.readAsDataURL(blob);
        };
        mediaRecorderRef.current = recorder;
        recorder.start();
      } catch {
        // Fallback to SpeechRecognition only if MediaRecorder is unsupported
      }
    }

    // Run bilingual browser recognition (regional script + English) in parallel for instant live preview
    if (SpeechRecognition) {
      const transcriptsByChannel = { regional: "", english: "" };
      const channels = [
        { key: "regional", lang: regionalLang },
        { key: "english", lang: "en-IN" },
      ];

      channels.forEach(({ key, lang }) => {
        try {
          const rec = new SpeechRecognition();
          rec.lang = lang;
          rec.interimResults = true;
          rec.continuous = true;
          rec.onresult = (event) => {
            let text = "";
            for (let i = 0; i < event.results.length; i++) {
              text += event.results[i][0].transcript;
            }
            transcriptsByChannel[key] = text.trim();
            // Prefer regional bilingual script (which preserves English drug names + regional words)
            const merged = transcriptsByChannel.regional || transcriptsByChannel.english;
            liveTranscriptRef.current = merged;
            setTranscript(merged);
          };
          rec.onerror = () => {};
          rec.start();
          recognizersRef.current.push(rec);
        } catch {
          // Ignore if browser restricts concurrent speech instances
        }
      });
    }

    setIsListening(true);
    setSpeechNotice(
      "Auto-detect listening active — speak naturally mixing English and Tamil/Hindi/Kannada in the same sentence, then click Stop & Summarize."
    );
  };

  const stopAutoMultilingualDictation = async () => {
    setIsListening(false);
    recognizersRef.current.forEach((r) => {
      try {
        r.stop();
      } catch {}
    });
    recognizersRef.current = [];

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      setSpeechNotice("Processing mixed-language speech and generating care summary...");
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    } else if (liveTranscriptRef.current.trim()) {
      await runExtraction(liveTranscriptRef.current.trim(), selectedPatientId);
    }
  };

  const submitAudioAndSummarize = async (audioBase64, mimeType) => {
    setIsExtracting(true);
    setWorkflowError("");
    try {
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId: selectedPatientId,
          audioBase64,
          mimeType,
          fallbackTranscript: liveTranscriptRef.current || transcript,
          consentConfirmed: true,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setWorkflowError(data.error || "Unable to transcribe speech.");
        setSpeechNotice("");
        return;
      }
      setTranscript(data.transcript);
      setDraft(data.draft);
      setExtractionSource(data.extractionSource);
      setApprovedInfo(null);
      setIsRevoked(false);
      setIsRecipientConfirmed(false);
      setCopyStatus("idle");
      setSpeechNotice("Mixed-language speech transcribed and structured below.");
    } catch {
      setWorkflowError("Network error while transcribing audio.");
    } finally {
      setIsExtracting(false);
    }
  };

  const runExtraction = async (overrideTranscript, overridePatientId) => {
    const textToExtract = (overrideTranscript ?? transcript).trim();
    const targetPatientId = overridePatientId ?? selectedPatientId;

    setWorkflowError("");
    if (!consentConfirmed) {
      setWorkflowError("Please check 'Patient/caregiver consent confirmed before dictation.' first.");
      return;
    }
    if (!textToExtract) {
      setWorkflowError("Please speak, type, or select a sample dictation before extracting.");
      return;
    }

    setIsExtracting(true);
    try {
      const response = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId: targetPatientId,
          transcript: textToExtract,
          consentConfirmed: true,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setWorkflowError(data.error || "Failed to structure dictation.");
        return;
      }
      setDraft(data.draft);
      setExtractionSource(data.extractionSource);
      setApprovedInfo(null);
      setIsRevoked(false);
      setIsRecipientConfirmed(false);
      setCopyStatus("idle");
    } catch {
      setWorkflowError("Network error while communicating with CareSay backend.");
    } finally {
      setIsExtracting(false);
    }
  };

  const handleSampleClick = (sample) => {
    setWorkflowError("");
    if (!consentConfirmed) {
      setWorkflowError(
        "Confirm patient/caregiver consent above before loading a sample dictation."
      );
      return;
    }
    setSelectedPatientId(sample.patientId);
    setTranscript(sample.transcript);
    runExtraction(sample.transcript, sample.patientId);
  };

  const updateMedicine = (index, updater) => {
    if (approvedInfo) return;
    setDraft((prev) => {
      const updated = [...prev.medicines];
      updated[index] = updater(updated[index]);
      return { ...prev, medicines: updated };
    });
  };

  const addMedicine = () => {
    if (approvedInfo) return;
    setDraft((prev) => ({
      ...prev,
      medicines: [
        ...prev.medicines,
        {
          id: `med-${prev.medicines.length + 1}`,
          name: "",
          strength: "",
          routine: { morning: false, afternoon: false, night: false },
          mealTiming: "",
          durationDays: "",
        },
      ],
    }));
  };

  const removeMedicine = (index) => {
    if (approvedInfo || draft.medicines.length <= 1) return;
    setDraft((prev) => ({
      ...prev,
      medicines: prev.medicines.filter((_, idx) => idx !== index),
    }));
  };

  const updateClinicalSection = (fieldKey, status, value) => {
    if (approvedInfo) return;
    setDraft((prev) => ({
      ...prev,
      [fieldKey]: { status, value },
    }));
  };

  const unresolvedItems = useMemo(() => {
    if (!draft) return [];
    const issues = [];

    draft.medicines.forEach((med, idx) => {
      const label = med.name.trim() || `Medicine #${idx + 1}`;
      if (!med.name.trim()) issues.push(`${label}: Missing medicine name`);
      if (!med.strength.trim()) issues.push(`${label}: Missing strength/dosage`);
      if (!med.routine.morning && !med.routine.afternoon && !med.routine.night) {
        issues.push(`${label}: Select Morning, Afternoon, or Night`);
      }
      if (!med.mealTiming) issues.push(`${label}: Select meal timing`);
      if (!String(med.durationDays).trim() || Number(med.durationDays) <= 0) {
        issues.push(`${label}: Missing duration (days)`);
      }
    });

    if (
      draft.labTests.status === "unresolved" ||
      (draft.labTests.status === "entered" && !draft.labTests.value.trim())
    ) {
      issues.push("Lab Tests: Enter test or mark 'Not Prescribed'");
    }
    if (
      draft.followUp.status === "unresolved" ||
      (draft.followUp.status === "entered" && !draft.followUp.value.trim())
    ) {
      issues.push("Follow-Up Visit: Enter visit plan or mark 'Not Applicable'");
    }
    if (
      draft.generalAdvice.status === "unresolved" ||
      (draft.generalAdvice.status === "entered" && !draft.generalAdvice.value.trim())
    ) {
      issues.push("Home Care Advice: Enter advice or mark 'Not Applicable'");
    }

    return issues;
  }, [draft]);

  const handleApproveCarePlan = async () => {
    if (!draft || unresolvedItems.length > 0) return;
    setWorkflowError("");
    setIsApproving(true);

    try {
      const response = await fetch(`/api/plans/${draft.draftId}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          consentConfirmed,
          medicines: draft.medicines,
          labTests: draft.labTests,
          followUp: draft.followUp,
          generalAdvice: draft.generalAdvice,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        setWorkflowError(data.error || "Approval blocked by clinical validation.");
        return;
      }
      setApprovedInfo(data);
      setIsRecipientConfirmed(false);
      setCopyStatus("idle");
    } catch {
      setWorkflowError("Failed to connect to backend for approval.");
    } finally {
      setIsApproving(false);
    }
  };

  const normalizedRecipientPhone = normalizePhone(recipientPhone);
  const canShareWhatsApp = Boolean(
    approvedInfo && !isRevoked && normalizedRecipientPhone && isRecipientConfirmed
  );

  const whatsappShareUrl = useMemo(() => {
    if (!canShareWhatsApp) return null;
    const message = `Your doctor-approved CareSay instructions:\n${carePlanUrl}`;
    return `https://wa.me/${normalizedRecipientPhone}?text=${encodeURIComponent(message)}`;
  }, [canShareWhatsApp, carePlanUrl, normalizedRecipientPhone]);

  const handleCopyLink = async () => {
    if (!approvedInfo || !carePlanUrl) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(carePlanUrl);
        setCopyStatus("copied");
        setTimeout(() => setCopyStatus((prev) => (prev === "copied" ? "idle" : prev)), 3000);
      } else {
        throw new Error("Clipboard API unavailable");
      }
    } catch {
      setCopyStatus("fallback");
      setTimeout(() => {
        if (manualCopyInputRef.current) {
          manualCopyInputRef.current.focus();
          manualCopyInputRef.current.select();
        }
      }, 50);
    }
  };

  const handleRevokeLink = async () => {
    if (!approvedInfo || isRevoked) return;
    setIsRevoking(true);
    try {
      const response = await fetch(`/api/plans/${approvedInfo.planToken}/revoke`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-clinician-secret": approvedInfo.revokeSecret,
        },
      });
      if (response.ok) {
        setIsRevoked(true);
      } else {
        const data = await response.json();
        setWorkflowError(data.error || "Unable to revoke link.");
      }
    } catch {
      setWorkflowError("Network error while revoking link.");
    } finally {
      setIsRevoking(false);
    }
  };

  const resetWorkflow = () => {
    setDraft(null);
    setApprovedInfo(null);
    setTranscript("");
    setWorkflowError("");
    setSpeechNotice("");
    setIsRevoked(false);
    setIsRecipientConfirmed(false);
    setCopyStatus("idle");
  };

  return (
    <div className="min-h-screen bg-slate-50 pb-16">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-700 font-bold text-white shadow-sm">
              CS
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-slate-900">CareSay</h1>
                <span className="rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  Simulated Demo Data
                </span>
              </div>
              <p className="text-xs text-slate-500">Doctor Outpatient Verification Console</p>
            </div>
          </div>

          <div
            role="status"
            aria-live="polite"
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${
              aiStatus.aiConfigured
                ? "border-teal-200 bg-teal-50 text-teal-800"
                : "border-amber-300 bg-amber-50 text-amber-900"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {aiStatus.aiConfigured
              ? "Live Groq Voice AI Active (Auto-Language)"
              : "API Key Not Set — Offline Demo Extraction Mode"}
          </div>
        </div>

        <div className="border-t border-teal-100 bg-teal-50/70 px-4 py-2 text-center text-xs font-medium text-teal-900">
          Clinician-approved instructions — not a medical validator or new prescription.
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 pt-6">
        {workflowError && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900"
          >
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>{workflowError}</div>
          </div>
        )}

        <section
          aria-labelledby="zone1-heading"
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-bold uppercase tracking-wider text-teal-700">
                Step 1 of 3
              </span>
              <h2 id="zone1-heading" className="text-lg font-bold text-slate-900">
                Outpatient Context & Voice Dictation
              </h2>
            </div>
            {draft && (
              <button
                type="button"
                onClick={resetWorkflow}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                New Consultation
              </button>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="patient-select"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                Select Outpatient Profile (Simulated Demo Data)
              </label>
              <select
                id="patient-select"
                value={selectedPatientId}
                disabled={Boolean(approvedInfo)}
                onChange={(e) => setSelectedPatientId(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:bg-slate-100"
              >
                {profiles.map((pt) => (
                  <option key={pt.id} value={pt.id}>
                    {pt.alias} ({pt.age}y, {pt.gender}) — {pt.visitReason}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center">
              <label
                htmlFor="consent-toggle"
                className={`flex w-full cursor-pointer items-start gap-3 rounded-xl border p-3.5 transition ${
                  consentConfirmed
                    ? "border-emerald-300 bg-emerald-50/70 text-emerald-950"
                    : "border-amber-300 bg-amber-50/70 text-amber-950"
                }`}
              >
                <input
                  id="consent-toggle"
                  type="checkbox"
                  checked={consentConfirmed}
                  disabled={Boolean(approvedInfo)}
                  onChange={(e) => {
                    setConsentConfirmed(e.target.checked);
                    setWorkflowError("");
                  }}
                  className="mt-1 h-5 w-5 rounded border-slate-400 text-teal-700 focus:ring-teal-600"
                />
                <span className="text-sm font-semibold leading-snug">
                  Patient/caregiver consent confirmed before dictation.
                </span>
              </label>
            </div>
          </div>

          <div className="mt-5">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              One-Click Mixed-Language Demo Dictations (No Microphone Needed):
            </p>
            <div className="flex flex-wrap gap-2">
              {SAMPLE_DICTATIONS.map((sample) => (
                <button
                  key={sample.id}
                  type="button"
                  disabled={Boolean(approvedInfo) || isExtracting}
                  onClick={() => handleSampleClick(sample)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-left text-xs font-semibold text-slate-800 transition hover:border-teal-600 hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>{sample.label}</span>
                  <span className="rounded bg-white px-1.5 py-0.5 text-[11px] font-medium text-teal-800 ring-1 ring-slate-200">
                    {sample.badge}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={Boolean(approvedInfo) || isExtracting}
                onClick={
                  isListening ? stopAutoMultilingualDictation : startAutoMultilingualDictation
                }
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition focus:outline-none focus:ring-2 focus:ring-offset-2 disabled:opacity-50 ${
                  isListening
                    ? "bg-rose-600 hover:bg-rose-700 focus:ring-rose-600"
                    : "bg-teal-700 hover:bg-teal-800 focus:ring-teal-700"
                }`}
              >
                {isListening ? (
                  <>
                    <MicOff className="h-4 w-4" />
                    Stop & Summarize
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4" />
                    Dictate Care Summary (Auto-Language)
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={Boolean(approvedInfo) || isExtracting || !transcript.trim()}
                onClick={() => runExtraction()}
                className="inline-flex items-center gap-2 rounded-xl border border-teal-700 bg-white px-4 py-2.5 text-sm font-semibold text-teal-800 transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isExtracting ? "Summarizing..." : "Structure Dictated Text"}
              </button>
            </div>

            {speechNotice && <p className="text-xs font-medium text-teal-800">{speechNotice}</p>}

            <div>
              <label
                htmlFor="transcript-box"
                className="mb-1 block text-xs font-semibold text-slate-600"
              >
                Verbatim Spoken / Dictated Summary
              </label>
              <textarea
                id="transcript-box"
                rows={2}
                value={transcript}
                disabled={Boolean(approvedInfo)}
                onChange={(e) => setTranscript(e.target.value)}
                placeholder="Click 'Dictate Care Summary (Auto-Language)' and speak English + Tamil/Hindi/Kannada naturally together..."
                className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:bg-slate-100"
              />
            </div>
          </div>
        </section>

        {draft && (
          <section
            aria-labelledby="zone2-heading"
            className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-teal-700">
                  Step 2 of 3
                </span>
                <h2 id="zone2-heading" className="text-lg font-bold text-slate-900">
                  Clinician Verification & Missing-Field Safety Gate
                </h2>
              </div>

              {approvedInfo ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Verified & Locked by Doctor
                </span>
              ) : unresolvedItems.length > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-bold text-amber-900">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  {unresolvedItems.length} Unresolved Clinical Item(s)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Ready for Approval
                </span>
              )}
            </div>

            {extractionSource && (
              <p className="mb-4 text-xs text-slate-500">
                Extraction mode: <span className="font-semibold">{extractionSource}</span>. CareSay
                never guesses unstated dosages or clinical decisions.
              </p>
            )}

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-800">Medicines</h3>
                {!approvedInfo && (
                  <button
                    type="button"
                    onClick={addMedicine}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Medicine
                  </button>
                )}
              </div>

              {draft.medicines.map((med, idx) => {
                const missingName = !med.name.trim();
                const missingStrength = !med.strength.trim();
                const missingRoutine =
                  !med.routine.morning && !med.routine.afternoon && !med.routine.night;
                const missingMeal = !med.mealTiming;
                const missingDuration =
                  !String(med.durationDays).trim() || Number(med.durationDays) <= 0;

                return (
                  <div
                    key={med.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"
                  >
                    <div className="mb-3 flex items-center justify-between">
                      <span className="text-xs font-bold uppercase tracking-wide text-slate-500">
                        Medicine #{idx + 1}
                      </span>
                      {!approvedInfo && draft.medicines.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeMedicine(idx)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 hover:text-rose-800"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
                          <span>Medicine Name (Verbatim)</span>
                          {missingName && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Missing
                            </span>
                          )}
                        </label>
                        <input
                          type="text"
                          value={med.name}
                          disabled={Boolean(approvedInfo)}
                          placeholder="e.g., Paracetamol"
                          onChange={(e) =>
                            updateMedicine(idx, (m) => ({ ...m, name: e.target.value }))
                          }
                          className={`w-full rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none ${
                            missingName
                              ? "border-amber-500 bg-amber-50 text-amber-950"
                              : "border-slate-300 bg-white text-slate-900"
                          }`}
                        />
                      </div>

                      <div>
                        <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
                          <span>Strength / Dosage</span>
                          {missingStrength && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Unstated — Enter
                            </span>
                          )}
                        </label>
                        <input
                          type="text"
                          value={med.strength}
                          disabled={Boolean(approvedInfo)}
                          placeholder="e.g., 650 mg"
                          onChange={(e) =>
                            updateMedicine(idx, (m) => ({ ...m, strength: e.target.value }))
                          }
                          className={`w-full rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none ${
                            missingStrength
                              ? "border-amber-500 bg-amber-50 text-amber-950 ring-2 ring-amber-400/40"
                              : "border-slate-300 bg-white text-slate-900"
                          }`}
                        />
                      </div>

                      <div>
                        <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
                          <span>Food / Meal Timing</span>
                          {missingMeal && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Select
                            </span>
                          )}
                        </label>
                        <select
                          value={med.mealTiming}
                          disabled={Boolean(approvedInfo)}
                          onChange={(e) =>
                            updateMedicine(idx, (m) => ({ ...m, mealTiming: e.target.value }))
                          }
                          className={`w-full rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none ${
                            missingMeal
                              ? "border-amber-500 bg-amber-50 text-amber-950"
                              : "border-slate-300 bg-white text-slate-900"
                          }`}
                        >
                          <option value="">-- Select Timing --</option>
                          <option value="after_food">After Food</option>
                          <option value="before_food">Before Food</option>
                          <option value="any_time">Any Time</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 flex items-center justify-between text-xs font-semibold text-slate-700">
                          <span>Duration (Days)</span>
                          {missingDuration && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              Missing
                            </span>
                          )}
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="365"
                          value={med.durationDays}
                          disabled={Boolean(approvedInfo)}
                          placeholder="e.g., 3"
                          onChange={(e) =>
                            updateMedicine(idx, (m) => ({ ...m, durationDays: e.target.value }))
                          }
                          className={`w-full rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none ${
                            missingDuration
                              ? "border-amber-500 bg-amber-50 text-amber-950"
                              : "border-slate-300 bg-white text-slate-900"
                          }`}
                        />
                      </div>
                    </div>

                    <div className="mt-3">
                      <div className="mb-1.5 flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-700">
                          Doctor-Approved Daily Schedule:
                        </span>
                        {missingRoutine && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                            Select at least one slot
                          </span>
                        )}
                      </div>
                      <div
                        className={`inline-flex flex-wrap gap-3 rounded-lg border p-2 ${
                          missingRoutine
                            ? "border-amber-500 bg-amber-50"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        {[
                          { key: "morning", label: "Morning" },
                          { key: "afternoon", label: "Afternoon" },
                          { key: "night", label: "Night" },
                        ].map((slot) => (
                          <label
                            key={slot.key}
                            className="inline-flex cursor-pointer items-center gap-2 px-2 py-1 text-sm font-medium text-slate-800"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(med.routine[slot.key])}
                              disabled={Boolean(approvedInfo)}
                              onChange={(e) =>
                                updateMedicine(idx, (m) => ({
                                  ...m,
                                  routine: { ...m.routine, [slot.key]: e.target.checked },
                                }))
                              }
                              className="h-4 w-4 rounded border-slate-400 text-teal-700 focus:ring-teal-600"
                            />
                            <span>{slot.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="mt-5 grid gap-4 md:grid-cols-3">
              {[
                {
                  key: "labTests",
                  title: "Lab Tests",
                  emptyStatus: "not_prescribed",
                  emptyButtonLabel: "Mark Not Prescribed",
                  emptyDisplay: "Not Prescribed",
                  placeholder: "e.g., CBC blood test tomorrow",
                },
                {
                  key: "followUp",
                  title: "Follow-Up Visit",
                  emptyStatus: "not_applicable",
                  emptyButtonLabel: "Mark Not Applicable",
                  emptyDisplay: "Not Applicable",
                  placeholder: "e.g., Review after 5 days",
                },
                {
                  key: "generalAdvice",
                  title: "Home Care Advice",
                  emptyStatus: "not_applicable",
                  emptyButtonLabel: "Mark Not Applicable",
                  emptyDisplay: "Not Applicable",
                  placeholder: "e.g., Drink plenty of warm water",
                },
              ].map((sec) => {
                const sectionData = draft[sec.key];
                const isExplicitEmpty = sectionData.status === sec.emptyStatus;
                const isUnresolved =
                  sectionData.status === "unresolved" ||
                  (sectionData.status === "entered" && !sectionData.value.trim());

                return (
                  <div
                    key={sec.key}
                    className={`rounded-xl border p-3.5 ${
                      isUnresolved
                        ? "border-amber-500 bg-amber-50/70"
                        : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-800">{sec.title}</span>
                      {isUnresolved ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          Unresolved
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-900">
                          Verified
                        </span>
                      )}
                    </div>

                    {isExplicitEmpty ? (
                      <div className="flex items-center justify-between rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700">
                        <span>{sec.emptyDisplay}</span>
                        {!approvedInfo && (
                          <button
                            type="button"
                            onClick={() => updateClinicalSection(sec.key, "unresolved", "")}
                            className="text-teal-700 underline hover:text-teal-900"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <input
                          type="text"
                          value={sectionData.value}
                          disabled={Boolean(approvedInfo)}
                          placeholder={sec.placeholder}
                          onChange={(e) =>
                            updateClinicalSection(
                              sec.key,
                              e.target.value.trim() ? "entered" : "unresolved",
                              e.target.value
                            )
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none"
                        />
                        {!approvedInfo && (
                          <button
                            type="button"
                            onClick={() => updateClinicalSection(sec.key, sec.emptyStatus, "")}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                          >
                            {sec.emptyButtonLabel}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {!approvedInfo && (
              <div className="mt-6 border-t border-slate-200 pt-4">
                {unresolvedItems.length > 0 && (
                  <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                    <p className="font-bold">
                      Approval locked until all clinical fields are explicitly resolved:
                    </p>
                    <ul className="mt-1 list-disc pl-5">
                      {unresolvedItems.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <button
                  type="button"
                  disabled={unresolvedItems.length > 0 || isApproving}
                  onClick={handleApproveCarePlan}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-bold text-white shadow-sm transition ${
                    unresolvedItems.length > 0
                      ? "cursor-not-allowed bg-slate-400"
                      : "bg-emerald-600 hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-offset-2"
                  }`}
                >
                  <CheckCircle2 className="h-5 w-5" />
                  {isApproving
                    ? "Approving & Generating Secure Token..."
                    : unresolvedItems.length > 0
                    ? `Resolve ${unresolvedItems.length} Unresolved Field(s) to Approve`
                    : "Verify & Approve Care Plan"}
                </button>
              </div>
            )}
          </section>
        )}

        {approvedInfo && (
          <section
            aria-labelledby="zone3-heading"
            className="rounded-2xl border-2 border-emerald-500 bg-white p-5 shadow-md sm:p-6"
          >
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-900">
                    <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                    Care Plan Approved
                  </span>
                  {isRevoked && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-3 py-1 text-xs font-bold text-rose-900">
                      <Ban className="h-4 w-4" />
                      Link Revoked
                    </span>
                  )}
                </div>
                <h2 id="zone3-heading" className="mt-1.5 text-lg font-bold text-slate-900">
                  Step 3: Dual Patient Access (Share Link + QR Code)
                </h2>
              </div>

              <button
                type="button"
                disabled={isRevoked || isRevoking}
                onClick={handleRevokeLink}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Ban className="h-3.5 w-3.5" />
                {isRevoked ? "Link Revoked" : isRevoking ? "Revoking..." : "Revoke Link"}
              </button>
            </div>

            {isRevoked ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm font-medium text-rose-900"
              >
                This care plan link has been revoked on the server. Any attempt to open it via
                WhatsApp, copied URL, or QR scan will now be blocked (HTTP 410).
              </div>
            ) : (
              <div className="grid gap-6 md:grid-cols-12">
                <div className="space-y-4 md:col-span-7">
                  <div>
                    <span className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-slate-600">
                      1. Select Recipient (Simulated Demo Numbers)
                    </span>
                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
                      {[
                        { id: "patient", label: "Patient" },
                        { id: "guardian", label: "Guardian" },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setRecipientType(tab.id);
                            setIsRecipientConfirmed(false);
                          }}
                          className={`rounded-lg py-2 text-sm font-bold transition ${
                            recipientType === tab.id
                              ? "bg-white text-teal-800 shadow-sm"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    {selectedProfile && (
                      <p className="mt-1 text-xs text-slate-500">
                        {recipientType === "guardian"
                          ? `Guardian profile: ${selectedProfile.guardianName} (Fictional demo number)`
                          : `Patient profile: ${selectedProfile.alias} (Fictional demo number)`}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="recipient-phone-input"
                      className="mb-1 flex items-center justify-between text-xs font-bold text-slate-700"
                    >
                      <span>2. Recipient Mobile Number</span>
                      {normalizedRecipientPhone ? (
                        <span className="text-emerald-700">
                          Valid: {formatIndianDisplay(normalizedRecipientPhone)}
                        </span>
                      ) : (
                        <span className="text-rose-600">Enter valid 10-digit Indian mobile</span>
                      )}
                    </label>
                    <input
                      id="recipient-phone-input"
                      type="tel"
                      value={recipientPhone}
                      onChange={(e) => {
                        setRecipientPhone(e.target.value);
                        setIsRecipientConfirmed(false);
                      }}
                      placeholder="+91 90000 00001"
                      className={`w-full rounded-xl border px-3.5 py-2.5 text-sm font-semibold focus:outline-none ${
                        normalizedRecipientPhone
                          ? "border-slate-300 bg-white text-slate-900 focus:border-teal-600"
                          : "border-rose-400 bg-rose-50 text-rose-950"
                      }`}
                    />
                  </div>

                  <label
                    htmlFor="confirm-recipient-checkbox"
                    className={`flex items-start gap-3 rounded-xl border p-3.5 transition ${
                      !normalizedRecipientPhone
                        ? "cursor-not-allowed border-slate-200 bg-slate-100 opacity-60"
                        : isRecipientConfirmed
                        ? "cursor-pointer border-emerald-400 bg-emerald-50 text-emerald-950"
                        : "cursor-pointer border-amber-300 bg-amber-50 text-amber-950"
                    }`}
                  >
                    <input
                      id="confirm-recipient-checkbox"
                      type="checkbox"
                      disabled={!normalizedRecipientPhone}
                      checked={isRecipientConfirmed}
                      onChange={(e) => setIsRecipientConfirmed(e.target.checked)}
                      className="mt-0.5 h-5 w-5 rounded border-slate-400 text-teal-700 focus:ring-teal-600"
                    />
                    <span className="text-xs font-semibold leading-relaxed">
                      <UserCheck className="mr-1 inline h-4 w-4 text-teal-700" />
                      I confirm sharing approved instructions with{" "}
                      <strong className="underline">
                        {recipientType === "guardian" ? "Guardian" : "Patient"}:{" "}
                        {normalizedRecipientPhone
                          ? formatIndianDisplay(normalizedRecipientPhone)
                          : "Invalid Number"}
                      </strong>
                    </span>
                  </label>

                  <div className="space-y-2.5 pt-1">
                    {canShareWhatsApp ? (
                      <a
                        href={whatsappShareUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#15803d] px-4 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#166534]"
                      >
                        <Share2 className="h-4 w-4" />
                        Share via WhatsApp
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="flex w-full cursor-not-allowed items-center justify-center gap-2 rounded-xl bg-slate-300 px-4 py-3 text-sm font-bold text-slate-600"
                      >
                        <Share2 className="h-4 w-4" />
                        Confirm Valid Recipient to Enable WhatsApp
                      </button>
                    )}
                    <p className="text-center text-[11px] text-slate-500">
                      Zero-key WhatsApp deep link — opens WhatsApp; press <strong>Send</strong> in
                      WhatsApp to deliver.
                    </p>

                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={handleCopyLink}
                        className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-800 hover:bg-slate-50"
                      >
                        {copyStatus === "copied" ? (
                          <>
                            <Check className="h-4 w-4 text-emerald-600" />
                            <span className="text-emerald-700">Link copied!</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" />
                            <span>Copy Link</span>
                          </>
                        )}
                      </button>

                      <a
                        href={carePlanUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-3.5 py-2.5 text-sm font-bold text-white hover:bg-teal-800"
                      >
                        <ExternalLink className="h-4 w-4" />
                        Open Patient View
                      </a>
                    </div>

                    {copyStatus === "fallback" && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 p-3">
                        <label
                          htmlFor="manual-copy-url"
                          className="mb-1 block text-xs font-bold text-amber-950"
                        >
                          Clipboard access restricted — press Ctrl+C (or Cmd+C) to copy:
                        </label>
                        <input
                          id="manual-copy-url"
                          ref={manualCopyInputRef}
                          type="text"
                          readOnly
                          value={carePlanUrl}
                          onFocus={(e) => e.target.select()}
                          className="w-full rounded-lg border border-amber-400 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                        />
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 p-5 text-center md:col-span-5">
                  <div className="mb-2 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-600">
                    <QrIcon className="h-4 w-4 text-teal-700" />
                    Clinic QR Code
                  </div>

                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="Doctor-approved care plan QR code"
                      className="h-48 w-48 rounded-xl border border-slate-200 bg-white p-2 shadow-sm"
                    />
                  ) : (
                    <div className="flex h-48 w-48 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs text-slate-400">
                      Generating QR...
                    </div>
                  )}

                  <p className="mt-3 text-[11px] font-medium text-slate-600">
                    Encodes token-only link (zero patient PII in QR payload).
                  </p>

                  {!isExplicitPublicBaseConfigured && (
                    <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-900">
                      On localhost, use Open Patient View—or open via your LAN IP / hosted link to
                      scan with a phone.
                    </p>
                  )}
                </div>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}