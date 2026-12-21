import { canUseRiderAssignment, hasRole, isAppRole, roleHome, type AppRole } from "@/utils/roles";
import React, { useEffect, useRef } from "react";
import { Navigate, useLocation, Outlet } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { toast } from "sonner";

interface ProtectedRouteProps {
  children?: React.ReactNode;
  allowedRoles?: readonly AppRole[];
  requiresRiderAssignment?: boolean;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({
  children,
  allowedRoles,
  requiresRiderAssignment = false,
}) => {
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();
  const hasAlertedRef = useRef(false);

  const isRoleAllowed =
    (allowedRoles ? hasRole(user?.role, allowedRoles) : isAppRole(user?.role)) &&
    (!requiresRiderAssignment || canUseRiderAssignment(user));
  const isAccountantLockedOut =
    isAuthenticated && user?.role === "Accountant" && location.pathname !== roleHome(user?.role);

  useEffect(() => {
    if (isAuthenticated && !isRoleAllowed && !isAccountantLockedOut && !hasAlertedRef.current) {
      hasAlertedRef.current = true;
      toast.error("Access Denied", {
        description: `Your account role (${user?.role || "User"}) does not have permission to access this page.`,
      });
    }
  }, [isAuthenticated, isRoleAllowed, isAccountantLockedOut, user?.role]);

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Enforce the accountant's isolated surface for direct URLs, history, and
  // otherwise staff-accessible routes from one central guard.
  if (isAccountantLockedOut) {
    return <Navigate to="/expenses" replace />;
  }

  if (!isRoleAllowed) {
    return <Navigate to={roleHome(user?.role)} replace />;
  }

  return children ? <>{children}</> : <Outlet />;
};

export default ProtectedRoute;
