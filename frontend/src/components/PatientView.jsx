import React, { useCallback, useEffect, useState } from "react";
import {
  Volume2,
  Square,
  Sun,
  Sunset,
  Moon,
  Utensils,
  FlaskConical,
  CalendarClock,
  HeartHandshake,
  ShieldAlert,
  CheckCircle2,
  Languages,
} from "lucide-react";

const LANGUAGE_OPTIONS = [
  { code: "en", native: "English", sub: "English" },
  { code: "ta", native: "தமிழ்", sub: "Tamil" },
  { code: "hi", native: "हिन्दी", sub: "Hindi" },
  { code: "kn", native: "ಕನ್ನಡ", sub: "Kannada" },
];

export default function PatientView({ planToken }) {
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [planData, setPlanData] = useState(null);
  const [selectedLang, setSelectedLang] = useState("en");
  const [showVerifiedEnglish, setShowVerifiedEnglish] = useState(true);

  const [availableVoices, setAvailableVoices] = useState([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingLabel, setSpeakingLabel] = useState("");
  const [voiceUnavailableNotice, setVoiceUnavailableNotice] = useState("");

  const fetchApprovedPlan = useCallback(async () => {
    try {
      const response = await fetch(`/api/plans/${encodeURIComponent(planToken)}`);
      const data = await response.json();
      if (!response.ok) {
        setStatus("error");
        setErrorMessage(
          data.error ||
            "This care plan link is invalid, expired, or has been revoked by the clinic."
        );
        return;
      }
      setPlanData(data);
      setStatus("ready");
    } catch {
      setStatus("error");
      setErrorMessage("Unable to reach CareSay clinic server. Please try again.");
    }
  }, [planToken]);

  useEffect(() => {
    fetchApprovedPlan();

    const onFocus = () => fetchApprovedPlan();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, [fetchApprovedPlan]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      if (list && list.length > 0) {
        setAvailableVoices(list);
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener("voiceschanged", loadVoices);
    };
  }, []);

  const stopAudio = () => {
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setSpeakingLabel("");
  };

  const speakText = (textToSpeak, langBcp47, activeBannerLabel) => {
    setVoiceUnavailableNotice("");
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setVoiceUnavailableNotice(
        "Audio voice unavailable for this language on your browser — please read the verified text instructions below."
      );
      return;
    }

    window.speechSynthesis.cancel();

    const voices =
      availableVoices.length > 0 ? availableVoices : window.speechSynthesis.getVoices();
    const langPrefix = langBcp47.split("-")[0].toLowerCase();
    const matchingVoice =
      voices.find((v) => v.lang.toLowerCase() === langBcp47.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));

    // Prevent falling back to an English voice that skips Tamil/Hindi/Kannada characters
    if (!matchingVoice && langPrefix !== "en") {
      setVoiceUnavailableNotice(
        "Audio voice unavailable for this language on this browser — please read the verified text instructions below (Tip: Open this same link in Microsoft Edge on Windows 11 for built-in Tamil, Hindi, and Kannada speech)."
      );
      return;
    }

    const utterance = new SpeechSynthesisUtterance(textToSpeak);
    utterance.lang = langBcp47;
    if (matchingVoice) {
      utterance.voice = matchingVoice;
    }
    utterance.rate = 0.92;

    utterance.onstart = () => {
      setIsSpeaking(true);
      setSpeakingLabel(activeBannerLabel);
    };
    utterance.onend = () => {
      setIsSpeaking(false);
      setSpeakingLabel("");
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
      setSpeakingLabel("");
      setVoiceUnavailableNotice(
        "Audio voice unavailable for this language on your browser — please read the verified text instructions below."
      );
    };

    window.speechSynthesis.speak(utterance);
  };

  if (status === "loading") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div className="w-full max-w-[480px] rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <p className="text-base font-semibold text-slate-700">
            Loading doctor-approved care plan...
          </p>
        </div>
      </div>
    );
  }

  if (status === "error" || !planData) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
        <div
          role="alert"
          className="w-full max-w-[480px] rounded-2xl border-2 border-rose-300 bg-white p-6 text-center shadow-sm"
        >
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-700">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900">Care Plan Link Unavailable</h1>
          <p className="mt-2 text-base leading-relaxed text-slate-700">{errorMessage}</p>
          <p className="mt-4 text-xs text-slate-500">
            Please contact your outpatient clinic for an updated doctor-approved link.
          </p>
        </div>
      </div>
    );
  }

  const currentBundle = planData.localizedBundle[selectedLang] || planData.localizedBundle.en;
  const englishBundle = planData.localizedBundle.en;
  const ui = currentBundle.ui;

  return (
    <div className="min-h-screen bg-slate-100 pb-12">
      <div className="mx-auto max-w-[480px] space-y-4 px-3 pt-4">
        <header className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-900">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
              CareSay Verified
            </span>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
              {ui.demoBadge}
            </span>
          </div>

          <h1 className="mt-2.5 text-xl font-extrabold leading-snug text-slate-900">
            {ui.pageTitle}
          </h1>
          <p className="mt-1 text-sm font-medium text-slate-600">
            Patient: <strong className="text-slate-900">{planData.patientAlias}</strong> (
            {planData.patientAge}y, {planData.patientGender})
          </p>

          <div className="mt-3 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold leading-relaxed text-teal-950">
            {ui.safetyBanner}
          </div>
        </header>

        <section
          aria-label="Choose Language"
          className="sticky top-2 z-20 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-md backdrop-blur"
        >
          <div className="grid grid-cols-2 gap-2">
            {LANGUAGE_OPTIONS.map((lang) => {
              const active = selectedLang === lang.code;
              return (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => {
                    stopAudio();
                    setVoiceUnavailableNotice("");
                    setSelectedLang(lang.code);
                  }}
                  aria-pressed={active}
                  className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl border-2 px-3 py-2 transition ${
                    active
                      ? "border-teal-700 bg-teal-700 text-white shadow-sm"
                      : "border-slate-200 bg-slate-50 text-slate-900 hover:border-teal-500"
                  }`}
                >
                  <span className="text-base font-extrabold leading-tight">{lang.native}</span>
                  <span
                    className={`text-[11px] font-medium ${
                      active ? "text-teal-100" : "text-slate-500"
                    }`}
                  >
                    {lang.sub}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedLang !== "en" && (
            <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <Languages className="h-3.5 w-3.5 text-teal-700" />
                {ui.verifiedEnglishLabel}
              </span>
              <button
                type="button"
                onClick={() => setShowVerifiedEnglish((v) => !v)}
                className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-teal-800 hover:bg-slate-200"
              >
                {showVerifiedEnglish ? "Hide English" : "Show English"}
              </button>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          {isSpeaking ? (
            <div className="space-y-2.5">
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl bg-teal-50 px-3 py-2 text-center text-sm font-bold text-teal-900"
              >
                🔊 {speakingLabel}
              </div>
              <button
                type="button"
                onClick={stopAudio}
                className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-base font-extrabold text-white shadow-sm hover:bg-rose-700"
              >
                <Square className="h-5 w-5 fill-current" />
                {ui.stopAudio}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() =>
                speakText(currentBundle.fullSpeechScript, currentBundle.speechLang, ui.speakingNow)
              }
              className="flex min-h-[56px] w-full items-center justify-center gap-2.5 rounded-xl bg-teal-700 px-4 py-3.5 text-lg font-extrabold text-white shadow-sm transition hover:bg-teal-800"
            >
              <Volume2 className="h-6 w-6" />
              {ui.listenAll}
            </button>
          )}

          {voiceUnavailableNotice && (
            <p
              role="status"
              className="mt-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold leading-relaxed text-amber-950"
            >
              {voiceUnavailableNotice}
            </p>
          )}
        </section>

        <section aria-labelledby="patient-meds-heading" className="space-y-3">
          <h2 id="patient-meds-heading" className="px-1 text-base font-extrabold text-slate-800">
            {ui.medicinesHeading} ({currentBundle.medicines.length})
          </h2>

          {currentBundle.medicines.map((med, idx) => {
            const enMed = englishBundle.medicines[idx];
            return (
              <article
                key={med.id}
                aria-label={`${med.name} ${med.strength}`}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-xl font-extrabold text-slate-900">
                      {med.name}{" "}
                      <span className="text-teal-800">{med.strength}</span>
                    </h3>
                    <span className="mt-1 inline-block rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-bold text-slate-800">
                      {med.localizedDurationText}
                      {selectedLang !== "en" && showVerifiedEnglish && enMed && (
                        <span className="ml-1.5 font-normal text-slate-500">
                          ({enMed.localizedDurationText})
                        </span>
                      )}
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-label={`${ui.listenMedicine}: ${med.name} ${med.strength}`}
                    onClick={() =>
                      speakText(med.speechLine, currentBundle.speechLang, ui.speakingNow)
                    }
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-teal-200 bg-teal-50 text-teal-800 hover:bg-teal-100"
                  >
                    <Volume2 className="h-5 w-5" />
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2">
                  {[
                    {
                      key: "morning",
                      active: med.routine.morning,
                      label: ui.morning,
                      enLabel: "Morning",
                      Icon: Sun,
                    },
                    {
                      key: "afternoon",
                      active: med.routine.afternoon,
                      label: ui.afternoon,
                      enLabel: "Afternoon",
                      Icon: Sunset,
                    },
                    {
                      key: "night",
                      active: med.routine.night,
                      label: ui.night,
                      enLabel: "Night",
                      Icon: Moon,
                    },
                  ].map(({ key, active, label, enLabel, Icon }) => (
                    <div
                      key={key}
                      className={`flex flex-col items-center justify-center rounded-xl border-2 px-2 py-2.5 text-center ${
                        active
                          ? "border-teal-600 bg-teal-50 text-teal-950"
                          : "border-slate-100 bg-slate-50 text-slate-400 opacity-55"
                      }`}
                    >
                      <Icon
                        className={`h-6 w-6 ${active ? "text-teal-700" : "text-slate-400"}`}
                        aria-hidden="true"
                      />
                      <span className="mt-1 text-sm font-extrabold leading-tight">{label}</span>
                      {selectedLang !== "en" && showVerifiedEnglish && (
                        <span className="text-[11px] font-medium">{enLabel}</span>
                      )}
                      <span className="sr-only">{active ? "Approved" : "Not scheduled"}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-amber-950 ring-1 ring-amber-200">
                  <Utensils className="h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
                  <span className="text-base font-extrabold">{med.localizedMealLabel}</span>
                  {selectedLang !== "en" && showVerifiedEnglish && enMed && (
                    <span className="text-xs font-semibold text-amber-800">
                      ({enMed.localizedMealLabel})
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </section>

        <section className="space-y-3">
          {[
            {
              key: "labTests",
              heading: ui.testsHeading,
              data: currentBundle.labTests,
              enData: englishBundle.labTests,
              Icon: FlaskConical,
            },
            {
              key: "followUp",
              heading: ui.followUpHeading,
              data: currentBundle.followUp,
              enData: englishBundle.followUp,
              Icon: CalendarClock,
            },
            {
              key: "generalAdvice",
              heading: ui.adviceHeading,
              data: currentBundle.generalAdvice,
              enData: englishBundle.generalAdvice,
              Icon: HeartHandshake,
            },
          ].map(({ key, heading, data, enData, Icon }) => (
            <div
              key={key}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="flex items-center gap-2 text-sm font-bold text-slate-600">
                <Icon className="h-5 w-5 text-teal-700" aria-hidden="true" />
                <span>{heading}</span>
              </div>
              <p
                className={`mt-1.5 text-base font-bold leading-relaxed ${
                  data.isEmptyState ? "text-slate-500" : "text-slate-900"
                }`}
              >
                {data.text}
              </p>
              {selectedLang !== "en" &&
                showVerifiedEnglish &&
                enData &&
                enData.text !== data.text && (
                  <p className="mt-1 text-xs font-medium text-slate-500">
                    {ui.verifiedEnglishLabel}: {enData.text}
                  </p>
                )}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}