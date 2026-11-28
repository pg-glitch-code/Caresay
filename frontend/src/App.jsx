import React from "react";
import DoctorConsole from "./components/DoctorConsole.jsx";
import PatientView from "./components/PatientView.jsx";

export default function App() {
  const pathname = window.location.pathname || "/";
  const careMatch = pathname.match(/^\/care\/([^/]+)\/?$/);

  if (careMatch) {
    const planToken = decodeURIComponent(careMatch[1]);
    return <PatientView planToken={planToken} />;
  }

  return <DoctorConsole />;
}