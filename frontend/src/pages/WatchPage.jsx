import React from "react";
import { useParams } from "react-router-dom";

export default function WatchPage() {
  const { tripId } = useParams();
  return (
    <div className="min-h-screen bg-[#050608] text-slate-100 p-6">
      <h1 className="text-xl font-semibold">Guardian Watch: {tripId}</h1>
      <p className="text-sm text-slate-400 mt-2">
        Zero-login Guardian Dashboard & Leaflet map will be completed in Step 7.
      </p>
    </div>
  );
}
