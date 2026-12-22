import { aiPlanSearch, aiPricing, isAiPlan } from "../utils/aiPlan";
import React, { useState, useEffect, useRef } from "react";
import { AuthHeader } from "./AuthHeader";
import { ArrowLeft, LogIn, Eye, EyeOff } from "lucide-react";
import { useNavigate, useLocation, Link } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { resumePlanSelection } from "../utils/ResumePlanSelection";
import { motion as Motion } from "framer-motion";
import { internalApplyDestination } from "../utils/jobShare";
import { externalApplyContinuation } from "../utils/externalApplicationLaunch";

export const SignIn = () => {
  const [formData, setFormData] = useState({
    email: "",
    password: "",
  });
  const [errors, setErrors] = useState({});
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, isAuthenticated, user, sessionMessage } = useAuth();
  // Capture before authentication/navigation can change router state. The
  // saved intent is validated by the continuation helper, never an arbitrary URL.
  const [continuation] = useState(() => externalApplyContinuation(location.state));
  const internalDestination = internalApplyDestination(location.state?.internalApply, user);
  const aiPlan = isAiPlan(location);
  const redirected = useRef(false);

  const message = location.state?.message || sessionMessage;

  // If user is already authenticated, redirect them
  useEffect(() => {
    if (isAuthenticated && !redirected.current) {
      redirected.current = true;
      if (continuation) {
        navigate(continuation.to, { replace: true, state: { externalApplyIntentId: continuation.intentId } });
        return;
      }
      if (internalDestination) {
        navigate(internalDestination, { replace: true });
        return;
      }
      if (aiPlan && user?.userType === "talent") {
        navigate(aiPricing, { replace: true });
        return;
      }
      // Check if there's a pending plan selection to resume
      const hasPendingSelection = resumePlanSelection(navigate);

      // If no pending selection, redirect based on user type
      if (!hasPendingSelection) {
        if (user?.userType === "talent") {
          navigate("/talent-dashboard");
        } else {
          navigate("/dashboard");
        }
      }
    }
  }, [isAuthenticated, navigate, continuation, internalDestination, user, aiPlan]);

  const handleInputChange = (field, value) => {
    setFormData({ ...formData, [field]: value });
  };

  const validateForm = () => {
    const newErrors = {};

    if (!formData.email.trim()) {
      newErrors.email = "Email is required";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      newErrors.email = "Invalid email format";
    }

    if (!formData.password) {
      newErrors.password = "Password is required";
    } else if (formData.password.length < 8) {
      newErrors.password = "Password must be at least 8 characters";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (isLoading) return;
    if (!validateForm()) return;

    setIsLoading(true);
    setErrors({});

    try {
      // Call the signIn method from AuthContext
      // Authentication publishes the session. The effect above owns the one
      // post-login redirect, including ordinary dashboard/plan sign-in.
      await signIn(formData.email, formData.password);
    } catch (err) {
      setErrors({
        submit: err.message || "Unable to sign in. Please try again.",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[rgba(6,67,167,0.20)] via-[rgba(59,130,246,0.20)] to-[#0E0E10]">
      <AuthHeader />
      <div className="container mx-auto px-4 py-12">
        {/* Back Button */}
        <Motion.button
          onClick={() => navigate("/")}
          className="flex items-center gap-2 text-gray-400 hover:text-white mb-8"
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.4, ease: "easeOut" }}
        >
          <ArrowLeft className="w-5 h-5" />
        </Motion.button>

        <Motion.div
          className="w-full max-w-md mx-auto"
          initial="initial"
          animate="animate"
        >
          {/* Icon */}
          <Motion.div
            className="flex justify-center mb-8"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.5, ease: "easeOut" }}
          >
            <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center">
              <LogIn className="w-8 h-8 text-blue-500" />
            </div>
          </Motion.div>

          {/* Heading */}
          <Motion.h1
            className="text-3xl font-semibold text-white text-center mb-2"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: "easeOut", delay: 0.1 }}
          >
            Welcome Back
          </Motion.h1>

          <Motion.p
            className="text-gray-400 text-center mb-4"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: "easeOut", delay: 0.15 }}
          >
            Sign in to continue to your account
          </Motion.p>

          {/* Redirect message */}
          {message && (
            <Motion.div
              className="mb-6 p-3 bg-blue-600/20 border border-blue-600/50 rounded-lg text-center"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: "easeOut", delay: 0.2 }}
            >
              <p className="text-blue-400 text-sm">{message}</p>
            </Motion.div>
          )}

          {/* Form Fields */}
          <div className="space-y-4">
            {/* Email */}
            <Motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: "easeOut", delay: 0.2 }}
            >
              <label className="text-sm text-gray-400 block mb-2">
                Email address
              </label>
              <input
                type="email"
                placeholder="your@email.com"
                value={formData.email}
                onChange={(e) => {
                  handleInputChange("email", e.target.value);
                  if (errors.email) setErrors({ ...errors, email: "" });
                }}
                disabled={isLoading}
                className={`w-full bg-transparent border ${
                  errors.email ? "border-red-500" : "border-gray-700"
                } text-white placeholder:text-gray-600 focus:border-blue-600 h-12 rounded-lg transition-colors px-4 focus:outline-none disabled:opacity-50`}
              />
              {errors.email && (
                <p className="text-red-500 text-xs mt-1">{errors.email}</p>
              )}
            </Motion.div>

            {/* Password */}
            <Motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: "easeOut", delay: 0.25 }}
            >
              <label className="text-sm text-gray-400 block mb-2">
                Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••••••"
                  value={formData.password}
                  onChange={(e) => {
                    handleInputChange("password", e.target.value);
                    if (errors.password) setErrors({ ...errors, password: "" });
                  }}
                  disabled={isLoading}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSubmit();
                  }}
                  className={`w-full bg-transparent border ${
                    errors.password ? "border-red-500" : "border-gray-700"
                  } text-white placeholder:text-gray-600 focus:border-blue-600 h-12 rounded-lg transition-colors px-4 pr-12 focus:outline-none disabled:opacity-50`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  disabled={isLoading}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors disabled:opacity-50"
                >
                  {showPassword ? (
                    <EyeOff className="w-5 h-5" />
                  ) : (
                    <Eye className="w-5 h-5" />
                  )}
                </button>
              </div>
              {errors.password && (
                <p className="text-red-500 text-xs mt-1">{errors.password}</p>
              )}
            </Motion.div>

            {/* Submit error */}
            {errors.submit && (
              <Motion.div
                className="p-3 bg-red-500/20 border border-red-500/50 rounded-lg"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, ease: "easeOut" }}
              >
                <p className="text-red-400 text-sm">{errors.submit}</p>
              </Motion.div>
            )}

            {/* Remember me & Forgot password */}
            <Motion.div
              className="flex justify-between items-center"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: "easeOut", delay: 0.3 }}
            >
              <label className="flex items-center gap-2 text-sm text-gray-400">
                <input type="checkbox" className="rounded" />
                Remember me
              </label>
              <Link
                to="/forgot-password"
                className="text-sm text-blue-500 hover:text-blue-400"
              >
                Forgot password?
              </Link>
            </Motion.div>

            {/* Submit Button */}
            <Motion.button
              onClick={handleSubmit}
              disabled={isLoading}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white rounded-lg py-3 h-12 font-medium mt-6 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, ease: "easeOut", delay: 0.35 }}
            >
              {isLoading ? "Signing In..." : "Sign In"}
            </Motion.button>

            {/* Sign up links */}
            <Motion.p
              className="text-center text-gray-400 text-sm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.5, ease: "easeOut", delay: 0.4 }}
            >
              Don't have an account?{" "}
              <Link
                to={aiPlan ? "/talent-signup" + aiPlanSearch : "/talent-signup"}
                className="text-blue-500 hover:text-blue-400"
              >
                Sign up as Talent
              </Link>{" "}
              or{" "}
              <Link
                to="/employer-signup"
                className="text-blue-500 hover:text-blue-400"
              >
                Employer
              </Link>
            </Motion.p>
          </div>
        </Motion.div>
      </div>
    </div>
  );
};

export default SignIn;
