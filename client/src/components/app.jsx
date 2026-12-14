import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/app.css";
import { apiPath } from "../api";
import GroupExpenses from "./group_expenses";
import GroupUsers from "./group_users";
import Auth from "./auth";
import GroupHome from "./group_home";
import Profile from "./profile";

function authHeaders(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function request(path, options = {}, token = "") {
  const response = await fetch(apiPath(path), {
    ...options,
    headers: { ...(options.headers || {}), ...authHeaders(token) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

function readStoredUser() {
  try {
    const raw = localStorage.getItem("splittr_user");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.username === "string") return parsed;
  } catch {
    localStorage.removeItem("splittr_user");
  }
  return null;
}

function validUsers(v) {
  return Array.isArray(v) ? v.filter((u) => u && typeof u.username === "string") : [];
}

function validDebts(v) {
  return Array.isArray(v)
    ? v.filter((d) => d && typeof d.from === "string" && typeof d.to === "string" && Number.isFinite(Number(d.amount)))
    : [];
}

function validExpenses(v) {
  return Array.isArray(v)
    ? v.filter(
        (e) =>
          e &&
          typeof e.title === "string" &&
          typeof e.lender === "string" &&
          Array.isArray(e.borrowers) &&
          Number.isFinite(Number(e.amount)),
      )
    : [];
}

function PublicTopbar({ onLogin, onSignup }) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">S</span>
        <div>
          <strong>Splittr</strong>
          <span>Shared expenses, simplified.</span>
        </div>
      </div>
      <div className="topbar-user public-actions">
        <button className="button button-ghost" onClick={onLogin}>
          Log in
        </button>
        <button className="button button-primary" onClick={onSignup}>
          Sign up
        </button>
      </div>
    </header>
  );
}

const EMPTY_DASHBOARD = {
  group: null,
  users: [],
  expenses: [],
  debts: [],
  optimisedDebts: [],
  userDebts: [],
};

function App() {
  const [token, setToken] = useState(() => localStorage.getItem("splittr_token") || "");
  const [currentUser, setCurrentUser] = useState(readStoredUser);
  const [selectedGroupId, setSelectedGroupId] = useState(
    () => new URLSearchParams(window.location.search).get("group") || localStorage.getItem("splittr_group") || "",
  );
  const [data, setData] = useState(EMPTY_DASHBOARD);
  const [groups, setGroups] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [messageType, setMessageType] = useState("success");
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState("login");
  const [profileOpen, setProfileOpen] = useState(false);
  const [isOptimised, setIsOptimised] = useState(false);

  const hasLoadedGroupRef = useRef(false);
  const dashboardSeqRef = useRef(0);
  const mutationInFlightRef = useRef(0);

  useEffect(() => {
    hasLoadedGroupRef.current = Boolean(data.group && data.group._id === selectedGroupId);
  }, [data.group, selectedGroupId]);

  const showToast = useCallback((text, type = "success") => {
    setMessage(text);
    setMessageType(type);
  }, []);

  const clearSelectedGroupStorage = useCallback(() => {
    localStorage.removeItem("splittr_group");
    setSelectedGroupId("");
    setData(EMPTY_DASHBOARD);
    setIsOptimised(false);
    setLoadError("");
    window.history.replaceState({}, "", window.location.pathname);
  }, []);

  const signOut = useCallback((notice = "") => {
    localStorage.removeItem("splittr_token");
    localStorage.removeItem("splittr_user");
    localStorage.removeItem("splittr_group");
    setToken("");
    setCurrentUser(null);
    setSelectedGroupId("");
    setData(EMPTY_DASHBOARD);
    setGroups([]);
    setProfileOpen(false);
    setAuthOpen(false);
    setLoadError("");
    setIsLoading(false);
    window.history.replaceState({}, "", window.location.pathname);
    if (notice) {
      setMessage(notice);
      setMessageType("error");
    }
  }, []);

  const applyDashboard = useCallback((d, seq = ++dashboardSeqRef.current) => {
    if (!d || seq < dashboardSeqRef.current) return false;
    setData({
      group: d.group,
      users: validUsers(d.users),
      expenses: validExpenses(d.expenses),
      debts: validDebts(d.debts),
      optimisedDebts: validDebts(d.optimisedDebts),
      userDebts: Array.isArray(d.userDebts) ? d.userDebts : [],
    });
    setIsOptimised(Boolean(d.group?.smartSplitEnabled));
    setLoadError("");
    return true;
  }, []);

  const refreshGroups = useCallback(async () => {
    if (!token) return [];
    try {
      const list = await request("/groups", {}, token);
      setGroups(Array.isArray(list) ? list : []);
      return list;
    } catch (e) {
      if (e.status === 401) {
        signOut("Your session expired. Please log in again.");
        return [];
      }
      throw e;
    }
  }, [token, signOut]);

  const refreshData = useCallback(
    async (silent = false) => {
      if (!selectedGroupId || !token) return false;
      const shouldShowInitialLoader = !silent && !hasLoadedGroupRef.current;
      if (shouldShowInitialLoader) {
        setIsLoading(true);
        setLoadError("");
      }
      const seq = ++dashboardSeqRef.current;
      try {
        const d = await request(`/groups/${selectedGroupId}/dashboard`, {}, token);
        if (seq !== dashboardSeqRef.current) return false;
        applyDashboard(d, seq);
        if (!silent) setMessage("");
        return true;
      } catch (e) {
        if (e.status === 401) {
          signOut("Your session expired. Please log in again.");
          return false;
        }
        if (
          e.status === 403 ||
          e.status === 404 ||
          e.status === 400 ||
          e.message.toLowerCase().includes("not a member")
        ) {
          clearSelectedGroupStorage();
          showToast(e.message, "error");
          refreshGroups().catch(() => {});
          return false;
        }
        if (!silent) {
          setLoadError(e.message);
          showToast(e.message, "error");
        }
        return false;
      } finally {
        if (shouldShowInitialLoader) setIsLoading(false);
      }
    },
    [selectedGroupId, token, applyDashboard, signOut, clearSelectedGroupStorage, showToast, refreshGroups],
  );

  useEffect(() => {
    if (!token || !currentUser) {
      setIsLoading(false);
      return;
    }
    refreshGroups()
      .catch((e) => showToast(e.message, "error"))
      .finally(() => {
        if (!selectedGroupId) setIsLoading(false);
      });
  }, [token, currentUser, selectedGroupId, refreshGroups, showToast]);

  useEffect(() => {
    if (!selectedGroupId || !token) {
      setIsOptimised(false);
      return;
    }
    refreshData(false);
  }, [token, selectedGroupId, refreshData]);

  useEffect(() => {
    if (!selectedGroupId || !token) return undefined;
    let active = true;
    let timerId = null;

    const scheduleNext = () => {
      if (!active) return;
      timerId = setTimeout(async () => {
        if (!active) return;
        if (document.visibilityState === "visible" && mutationInFlightRef.current === 0) {
          await refreshData(true);
        }
        scheduleNext();
      }, 8000);
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible" && mutationInFlightRef.current === 0) {
        refreshData(true);
      }
    };

    scheduleNext();
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      if (timerId) clearTimeout(timerId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [selectedGroupId, token, refreshData]);

  useEffect(() => {
    if (!message) return undefined;
    const t = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(t);
  }, [message]);

  const authenticated = (payload) => {
    localStorage.setItem("splittr_token", payload.token);
    localStorage.setItem("splittr_user", JSON.stringify(payload.user));
    setToken(payload.token);
    setCurrentUser(payload.user);
    setAuthOpen(false);
    setMessage("");
  };

  const openAuth = (mode = "login") => {
    setAuthMode(mode);
    setAuthOpen(true);
  };

  const selectGroup = (id) => {
    localStorage.setItem("splittr_group", id);
    setData(EMPTY_DASHBOARD);
    setLoadError("");
    setSelectedGroupId(id);
    window.history.replaceState({}, "", `?group=${encodeURIComponent(id)}`);
  };

  const leaveGroupView = () => {
    clearSelectedGroupStorage();
    refreshGroups().catch(() => {});
  };

  const setSmartSplit = async (enabled) => {
    mutationInFlightRef.current += 1;
    try {
      const result = await request(
        `/groups/${selectedGroupId}/smart-split`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        },
        token,
      );
      dashboardSeqRef.current += 1;
      setIsOptimised(Boolean(result.enabled));
      setData((current) => ({
        ...current,
        group: current.group ? { ...current.group, smartSplitEnabled: Boolean(result.enabled) } : current.group,
      }));
      showToast(
        enabled ? "Smart Split enabled for everyone in this group." : "Smart Split disabled for everyone in this group.",
        "success",
      );
    } catch (e) {
      if (e.status === 401) {
        signOut("Your session expired. Please log in again.");
      } else {
        showToast(e.message, "error");
      }
    } finally {
      mutationInFlightRef.current -= 1;
    }
  };

  const action = async (fn, success = "Saved.") => {
    mutationInFlightRef.current += 1;
    try {
      const result = await fn();
      if (result && result.dashboard) {
        applyDashboard(result.dashboard, ++dashboardSeqRef.current);
        showToast(success, "success");
        return true;
      }
      const refreshed = await refreshData(true);
      if (refreshed) showToast(success, "success");
      return refreshed;
    } catch (e) {
      if (e.status === 401) {
        signOut("Your session expired. Please log in again.");
      } else {
        showToast(e.message, "error");
      }
      return false;
    } finally {
      mutationInFlightRef.current -= 1;
    }
  };

  const addExpense = (expense, idempotencyKey) =>
    action(
      () =>
        request(
          `/groups/${selectedGroupId}/expenses`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
            },
            body: JSON.stringify(expense),
          },
          token,
        ),
      "Expense added.",
    );

  const editExpense = (expense) =>
    action(
      () =>
        request(
          `/groups/${selectedGroupId}/expenses/${expense._id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(expense),
          },
          token,
        ),
      "Expense updated.",
    );

  const deleteExpense = (id) =>
    action(
      () =>
        request(
          `/groups/${selectedGroupId}/expenses/${id}`,
          { method: "DELETE" },
          token,
        ),
      "Transaction removed.",
    );

  const settleDebt = (settlement, idempotencyKey) =>
    action(
      () =>
        request(
          `/groups/${selectedGroupId}/debts/settle`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
            },
            body: JSON.stringify(settlement),
          },
          token,
        ),
      "Settlement recorded.",
    );

  const clearDebt = (debt, mode = "direct", idempotencyKey) =>
    action(
      () =>
        request(
          `/groups/${selectedGroupId}/debts/${encodeURIComponent(debt.from)}/${encodeURIComponent(debt.to)}?mode=${encodeURIComponent(mode)}`,
          {
            method: "DELETE",
            headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
          },
          token,
        ),
      "Debt cleared.",
    );

  const leaveCurrentGroup = async () => {
    mutationInFlightRef.current += 1;
    try {
      await request(`/groups/${selectedGroupId}/leave`, { method: "POST" }, token);
      showToast("You left the group.", "success");
      leaveGroupView();
      return true;
    } catch (e) {
      if (e.status === 401) signOut("Your session expired. Please log in again.");
      else showToast(e.message, "error");
      return false;
    } finally {
      mutationInFlightRef.current -= 1;
    }
  };

  const deleteCurrentGroup = async () => {
    mutationInFlightRef.current += 1;
    try {
      await request(`/groups/${selectedGroupId}`, { method: "DELETE" }, token);
      showToast("Group deleted.", "success");
      leaveGroupView();
      return true;
    } catch (e) {
      if (e.status === 401) signOut("Your session expired. Please log in again.");
      else showToast(e.message, "error");
      return false;
    } finally {
      mutationInFlightRef.current -= 1;
    }
  };

  const updateProfile = (user) => {
    localStorage.setItem("splittr_user", JSON.stringify(user));
    setCurrentUser(user);
    setProfileOpen(false);
    showToast("Profile updated.", "success");
  };

  const group = useMemo(() => {
    const activeUser = currentUser?.username || "";
    const memberSet = new Set(data.users.map((u) => u.username));
    const extraUsers = [];
    const debts = isOptimised ? data.optimisedDebts : data.debts;

    for (const debt of debts) {
      for (const participant of [debt.from, debt.to]) {
        if (participant !== activeUser && !memberSet.has(participant)) {
          memberSet.add(participant);
          extraUsers.push({ username: participant, firstName: "Former", lastName: "member", former: true });
        }
      }
    }

    const otherUsers = [...data.users.filter((u) => u.username !== activeUser), ...extraUsers];
    const activeDebts = {};
    let balance = 0;

    for (const debt of debts) {
      if (debt.from === activeUser) {
        balance += debt.amount;
        activeDebts[debt.to] = debt;
      } else if (debt.to === activeUser) {
        balance -= debt.amount;
        activeDebts[debt.from] = debt;
      }
    }

    return {
      name: data.group?.name || "Group",
      groupId: selectedGroupId,
      inviteCode: data.group?.inviteCode || "",
      owner: data.group?.owner || "",
      smartSplitEnabled: Boolean(data.group?.smartSplitEnabled),
      userDebts: data.userDebts,
      users: data.users,
      activeUser,
      expenses: data.expenses,
      debts: data.debts,
      optimisedDebts: data.optimisedDebts,
      usersMinusActive: { users: otherUsers, debts: activeDebts, outstandingBalance: balance },
    };
  }, [data, currentUser, selectedGroupId, isOptimised]);

  if (!token || !currentUser) {
    return (
      <div className="app-shell">
        <PublicTopbar onLogin={() => openAuth("login")} onSignup={() => openAuth("register")} />
        <main className="page-container">
          {message && <div className={`toast ${messageType}`}>{message}</div>}
          <GroupHome guest onRequireAuth={openAuth} groups={[]} />
        </main>
        {authOpen && (
          <Auth
            modal
            initialMode={authMode}
            onClose={() => setAuthOpen(false)}
            onAuthenticated={authenticated}
          />
        )}
      </div>
    );
  }

  if (!selectedGroupId) {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="brand">
            <span className="brand-mark">S</span>
            <div>
              <strong>Splittr</strong>
              <span>Shared expenses, simplified.</span>
            </div>
          </div>
          <div className="topbar-user">
            <button className="profile-chip" onClick={() => setProfileOpen(true)}>
              <div className="avatar small">{currentUser.username[0]?.toUpperCase()}</div>
              <span>{currentUser.username}</span>
            </button>
            <button className="button button-ghost" onClick={() => signOut()}>
              Sign out
            </button>
          </div>
        </header>
        <main className="page-container">
          <GroupHome
            authOptions={() => ({ headers: authHeaders(token) })}
            authHeaders={() => authHeaders(token)}
            onSelectGroup={selectGroup}
            groups={groups}
            onRefreshGroups={refreshGroups}
          />
        </main>
        {profileOpen && (
          <Profile token={token} user={currentUser} onClose={() => setProfileOpen(false)} onUpdated={updateProfile} />
        )}
        {message && <div className={`toast ${messageType}`}>{message}</div>}
      </div>
    );
  }

  if (isLoading && !data.group) {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button className="button button-ghost" onClick={leaveGroupView}>
              ← Groups
            </button>
            <div className="brand compact">
              <span className="brand-mark">S</span>
              <div>
                <strong>Splittr</strong>
                <span>Loading your group…</span>
              </div>
            </div>
          </div>
        </header>
        <main className="page-container">
          <div className="loading-state">
            <div className="spinner" />
            <span>Loading group</span>
          </div>
        </main>
      </div>
    );
  }

  if (!data.group) {
    return (
      <div className="app-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button className="button button-ghost" onClick={leaveGroupView}>
              ← Groups
            </button>
            <div className="brand compact">
              <span className="brand-mark">S</span>
              <div>
                <strong>Splittr</strong>
                <span>Connection issue</span>
              </div>
            </div>
          </div>
          <div className="topbar-user">
            <button className="button button-ghost" onClick={() => signOut()}>
              Sign out
            </button>
          </div>
        </header>
        <main className="page-container">
          <div className="loading-state">
            <strong>Could not load this group</strong>
            <span>{loadError || "The server may still be waking up. Please try again."}</span>
            <div className="button-container">
              <button className="button button-primary" onClick={() => refreshData(false)}>
                Retry
              </button>
              <button className="button button-ghost" onClick={leaveGroupView}>
                Back to groups
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  const isOwner = String(group.owner) === String(currentUser._id);
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <button className="button button-ghost" onClick={leaveGroupView}>
            ← Groups
          </button>
          <div className="brand compact">
            <span className="brand-mark">S</span>
            <div>
              <strong>{group.name}</strong>
              <span>Group workspace</span>
            </div>
          </div>
        </div>
        <div className="topbar-user">
          <div className="invite-pill">
            Invite <strong>{group.inviteCode}</strong>
          </div>
          <button className="profile-chip" onClick={() => setProfileOpen(true)}>
            <div className="avatar small">{currentUser.username[0]?.toUpperCase()}</div>
            <span>{currentUser.username}</span>
          </button>
          <button className="button button-ghost" onClick={() => signOut()}>
            Sign out
          </button>
        </div>
      </header>
      <main className="page-container">
        {message && <div className={`toast ${messageType}`}>{message}</div>}
        <div className="page-grid">
          <GroupExpenses
            group={group}
            onAddExpense={addExpense}
            onEdit={editExpense}
            onDeleteExpense={deleteExpense}
          />
          <GroupUsers
            group={group}
            isOptimised={isOptimised}
            onClick={settleDebt}
            onClearDebt={clearDebt}
            onToggle={setSmartSplit}
            onLeaveGroup={leaveCurrentGroup}
            onDeleteGroup={deleteCurrentGroup}
            isOwner={isOwner}
          />
        </div>
      </main>
      {profileOpen && (
        <Profile token={token} user={currentUser} onClose={() => setProfileOpen(false)} onUpdated={updateProfile} />
      )}
    </div>
  );
}

export default App;
