import { hasRole, roleAccess } from "@/utils/roles";
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import apiClient, {
  ApiEnvironment,
  getApiEnvironment,
  getApiBaseUrl,
  setApiEnvironment,
  ENV_STORAGE_KEY,
  LEGACY_ENV_STORAGE_KEY,
} from "@/services/apiClient";
import {
  AUTH_SESSION_CHANGED_EVENT,
  clearAuthSession,
  isAuthStorageKey,
  readAuthState,
  saveAuthSession,
  updateAuthSessionUser,
  type UserProfile,
} from "@/services/authSession";
export type { UserProfile } from "@/services/authSession";

export interface AuthContextType {
  token: string | null;
  user: UserProfile | null;
  isAuthenticated: boolean;
  isOwner: boolean;
  sessionRejected: boolean;
  apiEnv: ApiEnvironment;
  apiBaseUrl: string;
  switchApiEnv: (env: ApiEnvironment) => void;
  login: (token: string, user: UserProfile) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [{ session, rejectedByServer }, setAuthState] = useState(() => readAuthState());
  const [apiEnv, setApiEnv] = useState<ApiEnvironment>(() => getApiEnvironment());
  const queryClient = useContext(QueryClientContext);
  const activeToken = useRef(session?.token);

  const syncSession = useCallback(() => {
    const nextState = readAuthState();
    if (activeToken.current && activeToken.current !== nextState.session?.token) {
      queryClient?.clear();
    }
    activeToken.current = nextState.session?.token;
    setAuthState(nextState);
  }, [queryClient]);

  const switchApiEnv = useCallback((env: ApiEnvironment) => {
    setApiEnv(env);
    setApiEnvironment(env);
  }, []);

  const login = useCallback((newToken: string, newUser: UserProfile) => {
    saveAuthSession(newToken, newUser);
    syncSession();
  }, [syncSession]);

  const logout = useCallback(() => {
    clearAuthSession();
    syncSession();
    window.location.href = "/login";
  }, [syncSession]);

  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (isAuthStorageKey(e.key)) syncSession();
      if (e.key === null || e.key === ENV_STORAGE_KEY || e.key === LEGACY_ENV_STORAGE_KEY) {
        setApiEnv(getApiEnvironment());
      }
    };

    window.addEventListener("storage", handleStorageChange);
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, syncSession);
    syncSession();
    return () => {
      window.removeEventListener("storage", handleStorageChange);
      window.removeEventListener(AUTH_SESSION_CHANGED_EVENT, syncSession);
    };
  }, [syncSession]);

  const token = session?.token ?? null;
  const user = session?.user ?? null;
  const role = user?.role;

  useEffect(() => {
    if (!token || role !== "Cashier") return;
    let request: AbortController | undefined;

    const refreshPermissions = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const { data } = await apiClient.get<UserProfile>("/auth/me", { signal: controller.signal });
        const current = readAuthState().session;
        if (!controller.signal.aborted && current?.token === token &&
            current.user.canAssignRiders !== data.canAssignRiders) {
          updateAuthSessionUser(token, { ...current.user, canAssignRiders: data.canAssignRiders });
          syncSession();
        }
      } catch {
        // The API enforces the current permission even when the profile refresh fails.
      }
    };

    void refreshPermissions();
    window.addEventListener("focus", refreshPermissions);
    return () => {
      request?.abort();
      window.removeEventListener("focus", refreshPermissions);
    };
  }, [apiEnv, role, syncSession, token]);

  const isAuthenticated = session !== null;
  const isOwner = hasRole(user?.role, roleAccess.owner);

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        isAuthenticated,
        isOwner,
        sessionRejected: rejectedByServer,
        apiEnv,
        apiBaseUrl: getApiBaseUrl(),
        switchApiEnv,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components -- The provider and consumers share this context.
export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

export default AuthContext;
