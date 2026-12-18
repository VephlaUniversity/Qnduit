import { Navigate, useParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { sharedJobDestination } from "../utils/jobShare";

export default function SharedJob() {
  const { id } = useParams();
  const { isLoading, isCheckingSession, user } = useAuth();
  if (isLoading || isCheckingSession) return <p role="status">Loading job…</p>;
  const to = sharedJobDestination(id, user);
  return to ? <Navigate replace to={to} /> : <p role="alert">This job is no longer available.</p>;
}
