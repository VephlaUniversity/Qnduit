import PublicTalentCv from "./components/profiles/PublicTalentCv";
import EmployerMessagingGate from "./components/employerDashboard/EmployerMessagingGate";
import { Header } from "./components/Header";
import { HowItWorksSection } from "./components/pages/HowItWorks";
import { QnduitLanding } from "./components/pages/QnduitLanding";
import { Footer } from "./components/Footer";
import { NotFound } from "./components/pages/NotFound";
import { ScrollToTop } from "./components/ScrollToTop";

import { ForTalents } from "./components/pages/ForTalents";
import { ForEmployers } from "./components/pages/ForEmployers";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { PrincinPage } from "./components/pages/PrincinPage";
import FeaturedSuccessStories from "./components/pages/FeaturedSuccessStories";

import { TalentsSearchManager } from "./components/TalentsSearchManager";
import { JobManager } from "./components/JobSearchManager";
import { AnimatePresence } from "framer-motion";
import { TalentSignup } from "./components/auth/TalentSignUp";
import { EmployerSignup } from "./components/auth/EmployerSignUp";
import { SignIn } from "./components/auth/SignIn";
import { ForgotPassword } from "./components/auth/ForgotPassword";
import { Payment } from "./components/auth/Payment";
import { PaymentSuccess } from "./components/auth/PaymentSuccess";
import PaymentCancelled from "./components/auth/PaymentCancelled";
import DashboardLayout from "./components/employerDashboard/DashboardLayout";
import DeleteProfile from "./components/employerDashboard/DeleteProfile";
import { ProtectedRoute } from "./components/ProtectedRoute";
import ChangePassword from "./components/employerDashboard/ChangePassword";
import Meeting from "./components/employerDashboard/Meeting";
import Messages from "./components/employerDashboard/Messages";
import MyPackages from "./components/employerDashboard/MyPackages";

import SavedCandidates from "./components/employerDashboard/SavedCandidates";
import ApplicantsJobs from "./components/employerDashboard/ApplicantJobs";
import SubmitJob from "./components/employerDashboard/SubmitJob";
import MyJob from "./components/employerDashboard/MyJob";
import ProfileSettings from "./components/employerDashboard/ProfileSettings";
import EmployerProfile from "./components/employerDashboard/EmployerProfile";
import Dashboard from "./components/employerDashboard/Dashboard";
import { AuthProvider } from "./components/context/AuthContext";
import TalentDashboard from "./components/talentDashboard/TalentDashboard";
import Contact from "./components/pages/Contact";
import { Toaster } from "./components/ui/toaster";
import { Toaster as SonnerToaster } from "sonner";
import About from "./components/pages/About";
import TermsOfService from "./components/pages/TermsOfService";
import PrivacyPolicy from "./components/pages/PrivacyPolicy";
import Blog from "./components/pages/Blog";
import BlogDetail from "./components/BlogDetails";
import SharedJob from "./components/jobs/SharedJob";
import JobDetails from "./components/pages/JobDetails";
import { TalentResultsWrapper } from "./components/employerDashboard/TalentResultWarapper";
import AdminDashboardLayout from "./components/adminDashboard/AdminDashboardLayout";
import ManageDiscountCodes from "./components/adminDashboard/ManageDiscountCodes";
import AdminProtectedRoute from "./components/adminDashboard/AdminProtectedRoute";
import AdminSignIn from "./components/adminDashboard/AdminSignIn";
import AdminOverview from "./components/adminDashboard/AdminOverview";
import ManageCandidates from "./components/adminDashboard/ManageCandidates";
import ManageEmployers from "./components/adminDashboard/ManageEmployers";
import ManageJobs from "./components/adminDashboard/ManageJobs";
import ManageAdminJobs from "./components/adminDashboard/ManageAdminJobs";
import ManageBlogs from "./components/adminDashboard/ManageBlogs";
import SubscriptionPlans from "./components/adminDashboard/SubscriptionPlans";
import SubscribedEmployers from "./components/adminDashboard/SubscribedEmployers";
import SubscribedCandidates from "./components/adminDashboard/SubscribedCandidates";
import SupportCenter from "./components/adminDashboard/SupportCenter";
import Followers from "./components/employerDashboard/Followers";
import UserSupport from "./components/support/UserSupport";

import UserProfileView from "./components/profiles/UserProfileView";
import ProfileViewHistory from "./components/profiles/ProfileViewHistory";

import PublicTalentProfile from "./components/profiles/PublicTalentProfile";
import TalentDirectory from "./components/pages/TalentDirectory";
import ExternalApplicationLaunch from "./components/jobs/ExternalApplicationLaunch";
import PublicTalentPortfolioVersion from "./components/profiles/PublicTalentPortfolioVersion";
import PublicTalentTestimonialRequest from "./components/profiles/PublicTalentTestimonialRequest";

import AI from "./components/pages/AI";

const AppContent = () => {
  const location = useLocation();

  const publicTalentProfileRegex = /^\/[^/]+\/?$/;
  const publicTalentPortfolioVersionRegex = /^\/([^/]+)\/[^/]+\/?$/;

  const isPublicTestimonialRequest = /^\/testimonial-request\/[^/]+\/[^/]+\/?$/.test(location.pathname);

  const reservedRoutes = new Set([
    "/talents",
    "/employers",
    "/pricing",
    "/how-it-works",
    "/contact",
    "/about-us",
    "/blog",
    "/AI",
    "/privacy-policy",
    "/terms-of-service",
    "/testimonials",
    "/find-talents",
    "/feature-talents",
    "/jobs",
    "/talent-signup",
    "/employer-signup",
    "/signin",
    "/forgot-password",
    "/payment",
    "/payment-success",
    "/admin-signin",
    "/admin-dashboard",
    "/dashboard",
    "/talent-dashboard",
  ]);

  const reservedVersionPrefixes = new Set([
    "/blog",
    "/jobs",
    "/payment",
    "/dashboard",
    "/talent-dashboard",
    "/admin-dashboard",
    "/employer",
  ]);

  const versionMatch = location.pathname.match(
    publicTalentPortfolioVersionRegex
  );

  const isPublicTalentPortfolioVersion =
    Boolean(versionMatch) &&
    !reservedVersionPrefixes.has(`/${versionMatch[1]}`);

  const isPublicTalentProfile =
    (publicTalentProfileRegex.test(location.pathname) &&
      !reservedRoutes.has(location.pathname)) ||
    /^\/[^/]+\/cv\/[^/]+\/?$/.test(location.pathname) ||
    isPublicTalentPortfolioVersion ||
    /^\/portfolio-share\/view\/[^/]+\/?$/.test(location.pathname) ||
    isPublicTestimonialRequest;

  const isAuthPage = location.pathname.startsWith("/external-apply/") ||
    [
      "/talent-signup",
      "/employer-signup",
      "/signin",
      "/forgot-password",
      "/payment",
      // employer dashboard
      "/dashboard",
      "/dashboard/profile",
      "/dashboard/profile-settings",
      "/dashboard/my-job",
      "/dashboard/submit-job",
      "/dashboard/applicants",
      "/dashboard/saved-candidates",
      "/dashboard/alerts",
      "/dashboard/packages",
      "/dashboard/messages",
      "/dashboard/talent-results",
      "/dashboard/talent-results/profile",
      "/dashboard/meeting",
      "/dashboard/change-password",
      "/dashboard/delete-profile",
      // talent dashboard
      "/talent-dashboard",
      "/talent-dashboard/profile",
      "/talent-dashboard/resumes",
      "/talent-dashboard/about",
      "/talent-dashboard/my-applied",
      "/talent-dashboard/saved-jobs",
      "/talent-dashboard/messages",
      "/talent-dashboard/following-employers",
      "/talent-dashboard/meeting",
      "/talent-dashboard/change-passwords",
      "/talent-dashboard/delete-profile",
      "/talent-dashboard/job-results/details/:id",
      "/talent-dashboard/job-results",
      // admin dashboard
      "/admin-signin",
      "/admin-dashboard",
      "/admin-dashboard/candidates",
      "/admin-dashboard/employers",
      "/admin-dashboard/jobs",
      "/admin-dashboard/subscription",
      "/admin-dashboard/subscription/employers",
      "/admin-dashboard/subscription/candidates",
      "/admin-dashboard/support",
    ].includes(location.pathname) ||
    location.pathname.startsWith("/talent-dashboard/") ||
    location.pathname.startsWith("/dashboard/") ||
    location.pathname.startsWith("/admin-dashboard/") ||
    location.pathname.startsWith("/payment/") ||
    location.pathname.startsWith("/employer/payment/");

  return (
    <div className="min-h-screen bg-[#0E0E10] text-white">
      <ScrollToTop />
      {!isAuthPage && !isPublicTalentProfile && <Header />}
      <AnimatePresence mode="wait">
        <Routes key={location.pathname} location={location}>
          <Route path="/" element={<QnduitLanding />} />
          <Route path="/talents" element={<ForTalents />} />
          <Route path="/employers" element={<ForEmployers />} />
          <Route path="/pricing" element={<PrincinPage />} />
          <Route path="/how-it-works" element={<HowItWorksSection />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/about-us" element={<About />} />
          <Route path="/AI" element={<AI />} />
          <Route path="/blog" element={<Blog />} />
          <Route path="/blog/:id" element={<BlogDetail />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route path="/terms-of-service" element={<TermsOfService />} />
          <Route path="/testimonials" element={<FeaturedSuccessStories />} />
          <Route path="/find-talents" element={<TalentsSearchManager />} />
          <Route path="/feature-talents" element={<TalentDirectory />} />
          <Route path="/jobs" element={<JobManager />} />
          <Route path="/jobs/share/:id" element={<SharedJob />} />
          <Route path="/jobs/:id" element={<JobDetails />} />
          <Route path="/external-apply/:source/:jobId" element={<ExternalApplicationLaunch key={location.key} />} />
          <Route
            path="/testimonial-request/:username/:token"
            element={<PublicTalentTestimonialRequest />}
          />
          <Route path="/:username/cv/:cvId" element={<PublicTalentCv />} />
          <Route
            path="/:username/:slug"
            element={<PublicTalentPortfolioVersion />}
          />
          <Route path="/portfolio-share/view" element={<NotFound />} />
          <Route path="/portfolio-share/view/:token" element={<PublicTalentPortfolioVersion />} />
          <Route path="/:username" element={<PublicTalentProfile />} />
          {/* SignIn/SignUp */}
          <Route path="/talent-signup" element={<TalentSignup />} />
          <Route path="/employer-signup" element={<EmployerSignup />} />
          <Route path="/signin" element={<SignIn />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/payment" element={<Payment />} />
          <Route path="/payment-success" element={<PaymentSuccess />} />
          {/* Talent payment results */}
          <Route path="/payment/success" element={<PaymentSuccess />} />
          <Route path="/payment/cancelled" element={<PaymentCancelled />} />

          {/* Employer payment results */}
          <Route
            path="/employer/payment/success"
            element={<PaymentSuccess />}
          />
          <Route
            path="/employer/payment/cancelled"
            element={<PaymentCancelled />}
          />

          {/* Protected routes */}
          <Route
            path="/dashboard/profile-views"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <ProfileViewHistory />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/users/:userType/:userId"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <UserProfileView />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <Dashboard />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/profile"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <EmployerProfile />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/profile-settings"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <ProfileSettings />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/my-job"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <MyJob />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/submit-job"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <SubmitJob />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/applicants"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <ApplicantsJobs />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/saved-candidates"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <SavedCandidates />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          <Route
            path="/dashboard/packages"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <MyPackages />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/messages"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <EmployerMessagingGate>
                    <Messages />
                  </EmployerMessagingGate>
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/meeting"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <Meeting />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/change-password"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <ChangePassword />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/delete-profile"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <DeleteProfile />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/talent-results"
            element={
              <ProtectedRoute>
                <TalentResultsWrapper />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/talent-results/profile"
            element={
              <ProtectedRoute>
                <TalentResultsWrapper />
              </ProtectedRoute>
            }
          />

          <Route
            path="/dashboard/followers"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <Followers />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dashboard/support"
            element={
              <ProtectedRoute>
                <DashboardLayout>
                  <UserSupport />
                </DashboardLayout>
              </ProtectedRoute>
            }
          />

          {/* Admin Dashboard Routes */}
          <Route path="/admin-signin" element={<AdminSignIn />} />
          <Route
            path="/admin-dashboard"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <AdminOverview />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route
            path="/admin-dashboard/candidates"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <ManageCandidates />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route
            path="/admin-dashboard/employers"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <ManageEmployers />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route
            path="/admin-dashboard/jobs"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <ManageJobs />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route path="/admin-dashboard/admin-jobs" element={<AdminProtectedRoute><AdminDashboardLayout><ManageAdminJobs /></AdminDashboardLayout></AdminProtectedRoute>} />
          <Route path="/admin-dashboard/blog" element={<AdminProtectedRoute><AdminDashboardLayout><ManageBlogs /></AdminDashboardLayout></AdminProtectedRoute>} />
          <Route
            path="/admin-dashboard/discount-codes"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <ManageDiscountCodes />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route path="/admin-dashboard/discount-codes/create" element={<Navigate to="/admin-dashboard/discount-codes?create=1" replace />} />
          <Route
            path="/admin-dashboard/subscription"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <SubscriptionPlans />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route
            path="/admin-dashboard/subscription/employers"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <SubscribedEmployers />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route
            path="/admin-dashboard/subscription/candidates"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <SubscribedCandidates />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />
          <Route
            path="/admin-dashboard/support"
            element={
              <AdminProtectedRoute>
                <AdminDashboardLayout>
                  <SupportCenter />
                </AdminDashboardLayout>
              </AdminProtectedRoute>
            }
          />

          {/* Anything else: 404 page */}
          <Route path="*" element={<NotFound />} />

          {/* Talent Dashboard Routes */}
          <Route
            path="/talent-dashboard/*"
            element={
              <ProtectedRoute>
                <TalentDashboard />
              </ProtectedRoute>
            }
          />
        </Routes>
      </AnimatePresence>
      {!isAuthPage && !isPublicTalentProfile && <Footer />}
      <Toaster />
      <SonnerToaster theme="dark" position="top-right" richColors closeButton />
    </div>
  );
};

const App = () => {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
};

export default App;
