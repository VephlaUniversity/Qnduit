import React from "react";
import { useAuth } from "../hooks/useAuth";
import { browserSessions } from "../utils/requestSafety";
import CvRewriteSection from "../CvRewriteSection";

const TalentCvRewrite = () => {
  const { user } = useAuth();

  const actor =
    user?.userType === "talent"
      ? `talent:${user.id || user._id}`
      : null;

  const owner = actor
    ? browserSessions().find(row => row.actor === actor)
    : null;

  if (!owner) {
    return (
      <div className="min-h-screen bg-[#0E0E10] p-4 md:p-6 lg:p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-1 h-8 bg-blue-600 rounded-full" />
          <h1 className="text-2xl md:text-3xl font-semibold text-white">
            AI CV Rewrite
          </h1>
        </div>

        <div className="bg-[#1A1A1E] rounded-lg border border-white/5 p-10 max-w-5xl flex items-center justify-center text-gray-400">
          Loading AI CV Rewrite...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0E0E10] p-4 md:p-6 lg:p-8">
      <div className="max-w-5xl">
        <CvRewriteSection
          key={`${actor}:${owner.token}`}
          owner={owner}
        />
      </div>
    </div>
  );
};

export default TalentCvRewrite;