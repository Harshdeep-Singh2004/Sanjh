import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import LandingPage from "./pages/LandingPage";
import RidePage from "./pages/RidePage";
import WatchPage from "./pages/WatchPage";
import DemoPage from "./pages/DemoPage";
import DemoRidePage from "./pages/DemoRidePage";
import DemoGuardianPage from "./pages/DemoGuardianPage";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<LandingPage />} />
        <Route path="/ride" element={<RidePage />} />
        <Route path="/watch/:tripId" element={<WatchPage />} />
        <Route path="/demo" element={<DemoPage />} />
        <Route path="/demo_ride/:tripId" element={<DemoRidePage />} />
        <Route path="/demo_guardian/:tripId" element={<DemoGuardianPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
