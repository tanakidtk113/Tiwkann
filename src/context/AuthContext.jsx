import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { api } from "../lib/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refreshUser = useCallback(async () => {
    const result = await api("/api/auth/me");
    setUser(result.user);
    setError("");
  }, []);

  useEffect(() => {
    let active = true;

    api("/api/auth/me")
      .then((result) => {
        if (active) {
          setUser(result.user);
          setError("");
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (credentials) => {
    const result = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(credentials),
    });
    setUser(result.user);
    setError("");
  }, []);

  const register = useCallback(async (details) => {
    const result = await api("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(details),
    });
    setUser(result.user);
    setError("");
  }, []);

  const logout = useCallback(async () => {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
  }, []);

  const deleteAccount = useCallback(async (confirmation) => {
    const result = await api("/api/me/account", {
      method: "DELETE",
      body: JSON.stringify(confirmation),
    });
    setUser(null);
    setError("");
    return result;
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      error,
      login,
      register,
      logout,
      deleteAccount,
      refreshUser,
    }),
    [user, loading, error, login, register, logout, deleteAccount, refreshUser]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}
