import { aiPricing, isAiPlan } from "../utils/aiPlan";
import { clearSignupPlan, savedSignupOwner, saveSignupPlan, useSignupIntro } from "../hooks/useSignupIntro";
import TalentSelect from "../talentDashboard/TalentSelect";
import "./authEnter.css";
import { COUNTRIES } from "../data/countries";
import { TALENT_OPTION_GROUPS } from "../data/talentOptions";
import TalentOptionPicker from "../talentDashboard/TalentOptionPicker";
import { useState } from "react";
import { AuthHeader } from "./AuthHeader";
import { TalentPlans } from "../TalentPlans";
import {
  User,
  Mail,
  Briefcase,
  Building2,
  DollarSign,
  ArrowLeft,
  Eye,
  EyeOff,
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import axios from "axios";
import { toast } from "sonner";
import ButtonSpinner from "../utils/ButtonSpinner";
import { useBusyAction } from "../utils/useBusyAction";
import { friendlyError } from "../utils/userMessage";
import { API_BASE_URL } from "../utils/api";
import { useAuth } from "../hooks/useAuth";
import { browserSessions } from "../utils/requestSafety";

const OTHER_ROLE = "__other__";
const ROLE_GROUPS = TALENT_OPTION_GROUPS;

export const TalentSignup = () => {
  const { busy, run } = useBusyAction();
  const aiPlan = isAiPlan(useLocation());
  const [resumedOwner] = useState(() => savedSignupOwner("talent"));
  const [currentStep, setCurrentStep] = useState(resumedOwner ? 5 : 1);
  const [formData, setFormData] = useState({
    email: "",
    firstName: "",
    lastName: "",
    password: "",
    verificationCode: "",
    role: "",
    roleOther: "",
    experience: "",
    location: "",
    skills: [],
    categories: [],
    resume: null,
    bio: "",
    linkedin: "",
    selectedPlan: aiPlan ? "public" : "",
  });
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState({});
  const navigate = useNavigate();
  const { verifySignup } = useAuth();
  const [signupOwner, setSignupOwner] = useState(resumedOwner);
  const intro = useSignupIntro("talent", signupOwner, currentStep === 5);
  const signupSession = () => browserSessions().find(owner => signupOwner && owner.actor === signupOwner.actor && owner.token === signupOwner.token);

  const handleInputChange = (field, value) => {
    setFormData({ ...formData, [field]: value });
  };

  const validateStep = () => {
    const newErrors = {};

    if (currentStep === 1) {
      if (!formData.email.trim()) {
        newErrors.email = "Email is required";
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
        newErrors.email = "Invalid email format";
      }

      if (!formData.firstName.trim()) {
        newErrors.firstName = "First name is required";
      }

      if (!formData.lastName.trim()) {
        newErrors.lastName = "Last name is required";
      }

      if (!formData.password) {
        newErrors.password = "Password is required";
      } else if (formData.password.length < 8) {
        newErrors.password = "Password must be at least 8 characters";
      } else if (!/^(?=.*[a-zA-Z])(?=.*\d)/.test(formData.password)) {
        newErrors.password = "Password must contain letters and numbers";
      }
    }

    // if (currentStep === 2) {
    //   if (formData.verificationCode !== "1111") {
    //     newErrors.verificationCode = "Invalid verification code";
    //   }
    // }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handlePlanSelection = async (planType, actionType) => {
    if (!signupSession()) return toast.error("Please sign in again before continuing.");
    if (actionType === "payLater") {
      clearSignupPlan("talent");
      navigate("/talent-dashboard");
      return;
    }
    const authToken = signupSession()?.token;

    if (!authToken) {
      toast.error("Your session has expired. Please verify your email again to continue.");
      return;
    }

    try {
      if (planType === "free") {
        const response = await axios.post(
          `${API_BASE_URL}/api/payments/create-checkout`,
          { plan: "free" },
          {
            headers: {
              Authorization: `Bearer ${authToken}`,
            },
          },
        );

        if (response.data?.free) {
          clearSignupPlan("talent");
          navigate("/talent-dashboard");
          return;
        }

        throw new Error(response.data?.message || "Unable to select free plan");
      }

      // Navigate for paid plans.
      navigate(`/payment?plan=${encodeURIComponent(planType)}&userType=talent`);
    } catch (error) {
      console.error("Talent plan selection error:", error);

      toast.error(
        friendlyError(
          error,
          "We couldn't save your plan. Please try again.",
        ),
      );
    }
  };

  const handleRegisterTalent = async () => {
    if (!validateStep()) return;

    try {
      const response = await axios.post(
        `${API_BASE_URL}/api/talents/register`,
        {
          email: formData.email,
          firstName: formData.firstName,
          lastName: formData.lastName,
          password: formData.password,
        },
      );

      if (response.data.success) {
        // store talentId for later steps
        localStorage.setItem("talentId", response.data.talentId);
        setCurrentStep(2);
      }
    } catch (error) {
      console.error(error);
      toast.error(
        friendlyError(
          error,
          "We couldn't complete your registration. Please try again.",
        ),
      );
    }
  };

  const nextStep = () => {
    if (validateStep()) {
      setCurrentStep(currentStep + 1);
    }
  };

  const prevStep = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    } else {
      navigate(-1);
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (file) {
      handleInputChange("resume", file);
    }
  };

  const handleVerifyEmail = async () => {
    if (!validateStep()) return;
    try {
      const verified = await verifySignup("talent", {
        email: formData.email,
        verificationCode: formData.verificationCode,
      });

      setSignupOwner({ actor: `talent:${verified.user.id}`, token: verified.token });
      setCurrentStep(3);
    } catch (error) {
      console.error(error);
      setErrors({ verificationCode: "Verification failed" });
    }
  };

  const handleProfileUpdate = async () => {
    const talentId = signupOwner?.actor.split(":")[1];
    const authToken = signupSession()?.token;

    if (!talentId) return toast.error("We couldn't find your sign-up. Please start again from step 1.");
    if (!authToken) return toast.error("Your session has expired. Please verify your email again to continue.");

    try {
      // Upload resume first
      if (formData.resume) {
        const resumeData = new FormData();
        resumeData.append("resume", formData.resume);

        await axios.post(`${API_BASE_URL}/api/talents/resume`, resumeData, {
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
        });
      }

      // Update the rest of the profile
      const profileData = {
        jobTitle:
          formData.role === OTHER_ROLE
            ? formData.roleOther.trim()
            : formData.role,
        categories: formData.categories,
        tags: formData.skills,
        experienceTime: formData.experience,
        location: formData.location,
        aboutMe: formData.bio,
        socialNetworks: {
          linkedin: formData.linkedin,
        },
      };

      const response = await axios.put(
        `${API_BASE_URL}/api/talents/${talentId}/profile`,
        profileData,
        {
          headers: {
            Authorization: `Bearer ${authToken}`,
          },
        },
      );

      if (response.data.success) {
        if (aiPlan && signupSession()) {
          clearSignupPlan("talent");
          navigate(aiPricing, { replace: true });
          return;
        }
        saveSignupPlan("talent", signupSession());
        setCurrentStep(5);
      }
    } catch (error) {
      console.error("Profile update error:", error);
      console.error("Response:", error.response?.data);

      toast.error(
        friendlyError(
          error,
          "We couldn't update your profile. Please try again.",
        ),
      );
    }
  };

  return (
    <div className="min-h-screen  bg-gradient-to-b from-[rgba(6,67,167,0.20)] via-[rgba(59,130,246,0.20)] to-[#0E0E10] relative overflow-x-clip">
      <AuthHeader />
      {currentStep > 1 && !(resumedOwner && currentStep === 5) && (
        <button
          onClick={prevStep}
          className="auth-enter-back absolute top-30 left-6 text-white hover:text-blue-400 flex items-center gap-2 transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
          <span>Previous Page</span>
        </button>
      )}

      <div className="container mx-auto min-h-[calc(100vh-80px)] py-8 px-4">
        {currentStep === 1 && (
          <div className="auth-enter w-full max-w-md mx-auto">
            <div className="flex justify-center mb-6">
              <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center">
                <User className="w-8 h-8 text-blue-600" />
              </div>
            </div>
            <h1 className="text-3xl font-normal text-white text-center mb-2">
              Your Career, Seen by
              <br />
              the right People
            </h1>
            <p className="text-gray-400 text-center mb-10">
              Qnduit puts you in front of your employers
            </p>

            <div className="space-y-5">
              <div>
                <label className="text-sm text-gray-400 block mb-2">
                  Email address
                </label>
                <input
                  type="email"
                  placeholder="Daniale@qnduit.com"
                  value={formData.email}
                  onChange={(e) => {
                    handleInputChange("email", e.target.value);
                    if (errors.email) setErrors({ ...errors, email: "" });
                  }}
                  className={`w-full bg-transparent border ${
                    errors.email ? "border-red-500" : "border-gray-700"
                  } text-white placeholder:text-gray-600 focus:border-blue-600 h-12 rounded-lg transition-colors px-4 focus:outline-none`}
                />
                {errors.email && (
                  <p className="text-red-500 text-xs mt-1">{errors.email}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="text-sm text-gray-400 block mb-2">
                    First Name
                  </label>
                  <input
                    type="text"
                    placeholder="John"
                    value={formData.firstName}
                    onChange={(e) => {
                      handleInputChange("firstName", e.target.value);
                      if (errors.firstName)
                        setErrors({ ...errors, firstName: "" });
                    }}
                    className={`w-full bg-transparent border ${
                      errors.firstName ? "border-red-500" : "border-gray-700"
                    } text-white placeholder:text-gray-600 focus:border-blue-600 h-12 rounded-lg transition-colors px-4 focus:outline-none`}
                  />
                  {errors.firstName && (
                    <p className="text-red-500 text-xs mt-1">
                      {errors.firstName}
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-sm text-gray-400 block mb-2">
                    Last Name
                  </label>
                  <input
                    type="text"
                    placeholder="Doe"
                    value={formData.lastName}
                    onChange={(e) => {
                      handleInputChange("lastName", e.target.value);
                      if (errors.lastName)
                        setErrors({ ...errors, lastName: "" });
                    }}
                    className={`w-full bg-transparent border ${
                      errors.lastName ? "border-red-500" : "border-gray-700"
                    } text-white placeholder:text-gray-600 focus:border-blue-600 h-12 rounded-lg transition-colors px-4 focus:outline-none`}
                  />
                  {errors.lastName && (
                    <p className="text-red-500 text-xs mt-1">
                      {errors.lastName}
                    </p>
                  )}
                </div>
              </div>

              <div>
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
                      if (errors.password)
                        setErrors({ ...errors, password: "" });
                    }}
                    className={`w-full bg-transparent border ${
                      errors.password ? "border-red-500" : "border-gray-700"
                    } text-white placeholder:text-gray-600 focus:border-blue-600 h-12 rounded-lg transition-colors px-4 pr-10 focus:outline-none`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="w-5 h-5" />
                    ) : (
                      <Eye className="w-5 h-5" />
                    )}
                  </button>
                </div>
                {errors.password ? (
                  <p className="text-red-500 text-xs mt-2">{errors.password}</p>
                ) : (
                  <p className="text-xs text-gray-500 mt-2 flex items-center gap-1.5">
                    <span className="w-1 h-1 rounded-full bg-gray-500"></span>
                    Password should be at least 8 alphanumeric characters
                  </p>
                )}
              </div>

              <button
                onClick={() => run("register", handleRegisterTalent)}
                disabled={!!busy}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white rounded-lg py-3 h-12 font-medium mt-6 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {busy === "register" ? (
                  <>
                    <ButtonSpinner className="mr-2 inline-block align-[-2px]" />
                    Creating account…
                  </>
                ) : (
                  <>
                Create account as Talent
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {currentStep === 2 && (
          <div className="auth-enter w-full max-w-md mx-auto">
            <div className="flex justify-center mb-6">
              <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center">
                <Mail className="w-8 h-8 text-blue-600" />
              </div>
            </div>
            <h1 className="text-3xl font-normal text-white text-center mb-2">
              Verify your email address
            </h1>
            <p className="text-gray-400 text-center mb-4">
              Enter the verification code we sent to
            </p>
            <p className="text-white text-center mb-10 font-medium">
              {formData.email}
            </p>

            <div className="flex justify-center gap-3 mb-8">
              {[0, 1, 2, 3].map((index) => (
                <input
                  key={index}
                  id={`otp-${index}`}
                  type="text"
                  maxLength={1}
                  value={formData.verificationCode[index] || ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    if (value.length <= 1 && /^\d*$/.test(value)) {
                      const newCode = formData.verificationCode.split("");
                      newCode[index] = value;
                      handleInputChange("verificationCode", newCode.join(""));
                      if (errors.verificationCode)
                        setErrors({ ...errors, verificationCode: "" });

                      if (value && index < 3) {
                        const nextInput = document.getElementById(
                          `otp-${index + 1}`,
                        );
                        if (nextInput) nextInput.focus();
                      }
                    }
                  }}
                  className={`w-16 h-16 text-2xl text-center bg-transparent border ${
                    errors.verificationCode
                      ? "border-red-500"
                      : "border-gray-700"
                  } text-white rounded-lg focus:border-blue-600 focus:outline-none`}
                />
              ))}
            </div>
            {errors.verificationCode && (
              <p className="text-red-500 text-xs text-center mb-4">
                {errors.verificationCode}
              </p>
            )}

            <button
              onClick={() => run("verify", handleVerifyEmail)}
              disabled={!!busy}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white rounded-lg py-3 h-12 font-medium transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {busy === "verify" ? (
                <>
                  <ButtonSpinner className="mr-2 inline-block align-[-2px]" />
                  Verifying…
                </>
              ) : (
                <>
              Verify email address
                </>
              )}
            </button>
          </div>
        )}

        {currentStep === 3 && (
          <div className="auth-enter w-full max-w-md mx-auto">
            <div className="flex justify-center mb-6">
              <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center">
                <Briefcase className="w-8 h-8 text-blue-600" />
              </div>
            </div>
            <h1 className="text-3xl font-normal text-white text-center mb-2">
              Tell us what you do best
            </h1>
            <p className="text-gray-400 text-center mb-10">
              Enter your field, years of experience
            </p>

            <div className="space-y-5">
              <div>
                <label className="text-sm text-gray-400 block mb-2">Role</label>
                <TalentSelect
                  value={formData.role}
                  onChange={(e) => handleInputChange("role", e.target.value)}
                  className="w-full bg-transparent border border-gray-700 text-white h-12 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="" disabled className="bg-[#1a2942]">
                    Select your role
                  </option>
                  {ROLE_GROUPS.map((group) => (
                    <optgroup
                      key={group.label}
                      label={group.label}
                      className="bg-[#1a2942]"
                    >
                      {group.roles.map((role) => (
                        <option
                          key={role.value}
                          value={role.value}
                          className="bg-[#1a2942]"
                        >
                          {role.value}
                          {role.aliases.length
                            ? ` (${role.aliases.join(", ")})`
                            : ""}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                  <option value={OTHER_ROLE} className="bg-[#1a2942]">
                    Other (type your own)
                  </option>
                </TalentSelect>
                {formData.role === OTHER_ROLE && (
                  <input
                    type="text"
                    maxLength={60}
                    value={formData.roleOther}
                    onChange={(e) =>
                      handleInputChange("roleOther", e.target.value)
                    }
                    placeholder="e.g. Podcast Producer, Welder, Legal Assistant"
                    className="mt-3 w-full bg-transparent border border-gray-700 text-white h-12 rounded-lg px-4 focus:outline-none focus:border-blue-600"
                  />
                )}
              </div>

              <div>
                <label className="text-sm text-gray-400 block mb-2">
                  Experience
                </label>
                <TalentSelect
                  value={formData.experience}
                  onChange={(e) =>
                    handleInputChange("experience", e.target.value)
                  }
                  className="w-full bg-transparent border border-gray-700 text-white h-12 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="" disabled className="bg-[#1a2942]">
                    Select your experience
                  </option>
                  <option value="Less than 1 Year" className="bg-[#1a2942]">
                    Less than 1 year
                  </option>
                  <option value="1-3 Years" className="bg-[#1a2942]">
                    1-3 years
                  </option>
                  <option value="3-5 Years" className="bg-[#1a2942]">
                    3-5 years
                  </option>
                  <option value="5 Years+" className="bg-[#1a2942]">
                    5+ years
                  </option>
                </TalentSelect>
              </div>

              <div>
                <label className="text-sm text-gray-400 block mb-2">
                  Location
                </label>
                <TalentSelect
                  value={formData.location}
                  onChange={(e) =>
                    handleInputChange("location", e.target.value)
                  }
                  className="w-full bg-transparent border border-gray-700 text-white h-12 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  <option value="" disabled className="bg-[#1a2942]">
                    Select your location
                  </option>
                  {COUNTRIES.map((country) => (
                    <option
                      key={country}
                      value={country}
                      className="bg-[#1a2942]"
                    >
                      {country}
                    </option>
                  ))}
                </TalentSelect>
              </div>

              <TalentOptionPicker
                label="Categories"
                kind="categories"
                value={formData.categories}
                onChange={(value) => handleInputChange("categories", value)}
              />
              <TalentOptionPicker
                label="Skills"
                kind="skills"
                value={formData.skills}
                onChange={(value) => handleInputChange("skills", value)}
              />

              <button
                onClick={nextStep}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white rounded-lg py-3 h-12 font-medium mt-6 transition-colors"
              >
                Proceed to Skills
              </button>
            </div>
          </div>
        )}

        {currentStep === 4 && (
          <div className="auth-enter w-full max-w-md mx-auto">
            <div className="flex justify-center mb-6">
              <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center">
                <Building2 className="w-8 h-8 text-blue-600" />
              </div>
            </div>
            <h1 className="text-3xl font-normal text-white text-center mb-2">
              Show off your skills
            </h1>
            <p className="text-gray-400 text-center mb-10">
              The more you share, the easier it is for employers to find you
            </p>

            <div className="space-y-5">
              <div>
                <label className="text-sm text-gray-400 block mb-2">
                  Upload Resume
                </label>
                <div className="border-2 border-dashed border-blue-600 rounded-lg p-8 text-center cursor-pointer hover:border-blue-500 transition-colors">
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx"
                    onChange={handleFileUpload}
                    className="hidden"
                    id="resume-upload"
                  />
                  <label htmlFor="resume-upload" className="cursor-pointer">
                    {formData.resume ? (
                      <div className="text-white">
                        <p className="text-sm font-medium">
                          {formData.resume.name}
                        </p>
                        <p className="text-xs text-green-500 mt-1">
                          ✓ Completed
                        </p>
                      </div>
                    ) : (
                      <div>
                        <p className="text-white text-sm mb-1">
                          Upload Resume here
                        </p>
                        <p className="text-xs text-gray-400">
                          Drop file or click here to choose file
                        </p>
                      </div>
                    )}
                  </label>
                </div>
              </div>

              <div>
                <label className="text-sm text-gray-400 block mb-2">
                  About You
                </label>
                <textarea
                  placeholder="Add a short bio about yourself"
                  value={formData.bio}
                  onChange={(e) => handleInputChange("bio", e.target.value)}
                  className="w-full bg-transparent border border-gray-700 text-white placeholder:text-gray-600 focus:border-blue-600 rounded-lg transition-colors min-h-[100px] px-4 py-3 focus:outline-none"
                />
              </div>

              <div>
                <label className="text-sm text-gray-400 block mb-2">
                  LinkedIn URL
                </label>
                <input
                  type="url"
                  placeholder="Enter LinkedIn URL"
                  value={formData.linkedin}
                  onChange={(e) =>
                    handleInputChange("linkedin", e.target.value)
                  }
                  className="w-full bg-transparent border border-gray-700 text-white placeholder:text-gray-600 focus:border-blue-600 h-12 rounded-lg transition-colors px-4 focus:outline-none"
                />
              </div>

              <button
                onClick={() => run("profile", handleProfileUpdate)}
                disabled={!!busy}
                className="w-full bg-blue-600 hover:bg-blue-700 text-white rounded-lg py-3 h-12 font-medium mt-6 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {busy === "profile" ? (
                  <>
                    <ButtonSpinner className="mr-2 inline-block align-[-2px]" />
                    Creating account…
                  </>
                ) : (
                  <>
                Create account as Talent
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {currentStep === 5 && (
          <div className="auth-enter @container mx-auto w-full max-w-4xl">
            <div className="mb-3 flex justify-center">
              <div className="w-16 h-16 rounded-full bg-white flex items-center justify-center">
                <DollarSign className="w-8 h-8 text-blue-600" />
              </div>
            </div>
            <h1 className="text-3xl font-normal text-white text-center mb-2">
              Secure your place directly
              <br />
              in front of employers
            </h1>
            <p className="mb-5 text-center text-gray-400">
              Start building your career today. Safe payments, cancel anytime.
            </p>

            {intro.notice && <p role="status" className="mb-6 text-center text-gray-300">{intro.notice}</p>}
            <TalentPlans
              compactSignup
              intro={signupOwner && { signup: true, expectedActor: signupOwner.actor, blocked: intro.blocked }}
              selectedPlan={formData.selectedPlan}
              onSelectPlan={(plan) => handleInputChange("selectedPlan", plan)}
              onPlanAction={handlePlanSelection}
            />
          </div>
        )}
      </div>
    </div>
  );
};
