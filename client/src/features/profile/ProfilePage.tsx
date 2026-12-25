import { Redirect } from "wouter";

/** Your profile is edited on the dashboard. This keeps the old address working. */
export default function Profile() {
  return <Redirect to="/dashboard" replace />;
}
