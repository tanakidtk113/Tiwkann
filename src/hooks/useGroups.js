import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";

export default function useGroups() {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("ทั้งหมด");
  const [mode, setMode] = useState("ทั้งหมด");

  const refresh = useCallback(async () => {
    setError("");
    const result = await api("/api/groups");
    setGroups(result.groups);
  }, []);

  useEffect(() => {
    let active = true;

    api("/api/groups")
      .then((result) => {
        if (active) setGroups(result.groups);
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

  const visible = useMemo(() => {
    const searchTerm = query.trim().toLocaleLowerCase();
    return groups.filter((group) => {
      const matchCategory =
        category === "ทั้งหมด" || group.category === category;
      const matchMode = mode === "ทั้งหมด" || group.mode === mode;
      const searchText = [
        group.title,
        group.category,
        group.subject,
        group.topic,
        group.location,
      ]
        .join(" ")
        .toLocaleLowerCase();

      return matchCategory && matchMode && searchText.includes(searchTerm);
    });
  }, [groups, query, category, mode]);

  async function join(groupId) {
    setNotice("");
    setError("");
    try {
      const result = await api(`/api/groups/${groupId}/join-requests`, {
        method: "POST",
      });
      setNotice(result.message);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return {
    groups,
    visible,
    loading,
    error,
    query,
    setQuery,
    category,
    setCategory,
    mode,
    setMode,
    join,
    notice,
    setNotice,
    refresh,
  };
}
