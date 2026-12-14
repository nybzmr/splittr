import React, { useEffect, useMemo, useRef, useState } from "react";
import "../styles/group_users.css";
import { createIdempotencyKey, formatPaise, paiseToInput, parseMoneyInput } from "../utils/money";

function debtKey(debt) {
  return `${debt.from}->${debt.to}`;
}

function GroupUsers(props) {
  const [settleAmount, setSettleAmount] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [settleBusy, setSettleBusy] = useState(false);
  const [clearingKey, setClearingKey] = useState("");
  const [confirmClearKey, setConfirmClearKey] = useState("");
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [confirmLifecycle, setConfirmLifecycle] = useState(false);

  const settleRef = useRef(false);
  const clearRef = useRef(false);
  const lifecycleRef = useRef(false);
  const settleIdemRef = useRef(createIdempotencyKey());
  const clearIdemRef = useRef(createIdempotencyKey());

  const activeUser = props.group.activeUser;
  const activeMode = props.isOptimised ? "optimised" : "direct";
  const debtMap = props.group.usersMinusActive.debts;
  const people = props.group.usersMinusActive.users;

  const activeList = props.isOptimised ? props.group.optimisedDebts : props.group.debts;
  const settleableDebts = useMemo(
    () =>
      activeList
        .filter((debt) => debt.from === activeUser || debt.to === activeUser)
        .map((debt) => ({
          ...debt,
          key: debtKey(debt),
          direction: debt.from === activeUser ? "outgoing" : "incoming",
          otherUser: debt.from === activeUser ? debt.to : debt.from,
        })),
    [activeList, activeUser],
  );

  useEffect(() => {
    if (!settleableDebts.some((d) => d.key === selectedKey)) {
      setSelectedKey(settleableDebts[0]?.key || "");
      setSettleAmount("");
      settleIdemRef.current = createIdempotencyKey();
    }
  }, [settleableDebts, selectedKey]);

  const selectedDebt = settleableDebts.find((d) => d.key === selectedKey) || null;
  const parsedSettle = parseMoneyInput(settleAmount);
  const settlePaise = parsedSettle.valid ? parsedSettle.paise : 0;

  const settleValidation = (() => {
    if (!selectedDebt || !settleAmount.trim()) return "";
    if (!parsedSettle.valid) return parsedSettle.error;
    if (settlePaise > selectedDebt.amount) {
      return `Cannot exceed ${formatPaise(selectedDebt.amount)}.`;
    }
    return "";
  })();

  const canSettle =
    !settleBusy &&
    Boolean(selectedDebt) &&
    parsedSettle.valid &&
    settlePaise > 0 &&
    settlePaise <= (selectedDebt?.amount || 0);

  async function settleUp(event) {
    event.preventDefault();
    if (!canSettle || settleRef.current) return;
    settleRef.current = true;
    setSettleBusy(true);
    try {
      const ok = await props.onClick(
        {
          from: selectedDebt.from,
          to: selectedDebt.to,
          amount: settlePaise,
          mode: activeMode,
        },
        settleIdemRef.current,
      );
      if (ok) {
        setSettleAmount("");
        settleIdemRef.current = createIdempotencyKey();
      }
    } finally {
      settleRef.current = false;
      setSettleBusy(false);
    }
  }

  async function handleClearDebt(debt) {
    if (clearRef.current) return;
    const key = debtKey(debt);
    clearRef.current = true;
    setClearingKey(key);
    try {
      const ok = await props.onClearDebt(debt, activeMode, clearIdemRef.current);
      if (ok) {
        setConfirmClearKey("");
        clearIdemRef.current = createIdempotencyKey();
      }
    } finally {
      clearRef.current = false;
      setClearingKey("");
    }
  }

  const directCount = props.group.debts.length;
  const optimisedCount = props.group.optimisedDebts.length;
  const showSmartSummary = props.isOptimised && (directCount > 0 || optimisedCount > 0);
  const smartSplitDisabled = directCount === 0 && optimisedCount === 0;

  const myNetRecord = props.group.userDebts?.find((item) => item.username === activeUser);
  const myNet = Number(myNetRecord?.netDebt || 0);
  const hasDirectDebt = props.group.debts.some(
    (d) => d.from === activeUser || d.to === activeUser,
  );
  const canLeave = myNet === 0 && !hasDirectDebt;
  const allMembersSettled =
    directCount === 0 &&
    Array.isArray(props.group.userDebts) &&
    props.group.userDebts.every((item) => Number(item.netDebt || 0) === 0);

  async function handleLifecycleAction() {
    if (lifecycleRef.current) return;
    if (props.isOwner && !allMembersSettled) return;
    if (!props.isOwner && !canLeave) return;
    lifecycleRef.current = true;
    setLifecycleBusy(true);
    try {
      if (props.isOwner) await props.onDeleteGroup();
      else await props.onLeaveGroup();
    } finally {
      lifecycleRef.current = false;
      setLifecycleBusy(false);
      setConfirmLifecycle(false);
    }
  }

  return (
    <section className="panel members-panel">
      <div className="panel-header members-header">
        <div>
          <span className="eyebrow">Balances</span>
          <h2>Group members</h2>
          <p>
            {props.isOptimised
              ? "Showing Smart Split transfers to settle everyone efficiently."
              : "Record partial or full settlements in either direction."}
          </p>
        </div>
        <label
          className={`smart-toggle ${smartSplitDisabled ? "disabled" : ""}`}
          title={
            smartSplitDisabled
              ? "Add an expense before using Smart Split."
              : "This setting is shared by everyone in the group."
          }
        >
          <span>Smart Split</span>
          <input
            type="checkbox"
            checked={props.isOptimised}
            disabled={smartSplitDisabled}
            onChange={(e) => props.onToggle(e.target.checked)}
          />
          <span className="toggle-track">
            <span />
          </span>
        </label>
      </div>

      {showSmartSummary && (
        <div className="smart-summary">
          <div>
            <span>Current</span>
            <strong>{directCount}</strong>
            <small>payment{directCount === 1 ? "" : "s"}</small>
          </div>
          <div className="smart-arrow">→</div>
          <div>
            <span>Optimized</span>
            <strong>{optimisedCount}</strong>
            <small>payment{optimisedCount === 1 ? "" : "s"}</small>
          </div>
          <div className="smart-note">
            {optimisedCount < directCount
              ? "Smart Split reduces the number of transfers needed to settle the group."
              : "Balances are already at the minimum possible number of payments."}
          </div>
        </div>
      )}

      {settleableDebts.length > 0 && (
        <form className="settle-card" onSubmit={settleUp}>
          <div>
            <span className="eyebrow">
              {props.isOptimised ? "Settle Smart Split debt" : "Settle a debt"}
            </span>
            <strong>
              {selectedDebt?.direction === "outgoing"
                ? `You owe ${selectedDebt.otherUser} ${formatPaise(selectedDebt.amount)}`
                : `${selectedDebt?.otherUser} owes you ${formatPaise(selectedDebt?.amount)}`}
            </strong>
          </div>
          <div className="settle-form">
            <select
              value={selectedKey}
              disabled={settleBusy}
              onChange={(e) => {
                setSelectedKey(e.target.value);
                settleIdemRef.current = createIdempotencyKey();
              }}
            >
              {settleableDebts.map((debt) => (
                <option key={debt.key} value={debt.key}>
                  {debt.direction === "outgoing"
                    ? `Pay ${debt.otherUser} (${formatPaise(debt.amount)})`
                    : `From ${debt.otherUser} (${formatPaise(debt.amount)})`}
                </option>
              ))}
            </select>
            <div className="settle-amount-wrap">
              <input
                value={settleAmount}
                disabled={settleBusy}
                onChange={(e) => {
                  setSettleAmount(e.target.value);
                  settleIdemRef.current = createIdempotencyKey();
                }}
                type="number"
                min="0.01"
                max="1000000"
                step="0.01"
                placeholder="Amount"
              />
              {selectedDebt && (
                <button
                  type="button"
                  className="full-fill-btn"
                  disabled={settleBusy}
                  onClick={() => {
                    setSettleAmount(paiseToInput(selectedDebt.amount));
                    settleIdemRef.current = createIdempotencyKey();
                  }}
                >
                  Full
                </button>
              )}
            </div>
            <button type="submit" className="button button-primary" disabled={!canSettle || settleBusy}>
              {settleBusy ? (
                <span className="btn-busy">
                  <span className="btn-spinner" /> Settling…
                </span>
              ) : (
                "Settle"
              )}
            </button>
          </div>
          {settleValidation && <span className="settle-error">{settleValidation}</span>}
        </form>
      )}

      {people.length === 0 ? (
        <div className="empty-state">
          <strong>No other members</strong>
          <span>Invite someone to start sharing expenses.</span>
        </div>
      ) : (
        <div className="member-list">
          {people.map((user) => {
            const debt = debtMap[user.username];
            const owesYou = debt && debt.from === user.username;
            const youOwe = debt && debt.to === user.username;
            const key = debt ? debtKey(debt) : "";
            const isClearingThis = clearingKey === key;
            const isConfirmingThis = confirmClearKey === key;

            return (
              <div className="member-row-wrap" key={user.username}>
                <div className="member-row">
                  <div className="avatar">{user.username[0]?.toUpperCase()}</div>
                  <div className="member-info">
                    <strong>{user.username}</strong>
                    <span>
                      {user.firstName} {user.lastName}
                    </span>
                  </div>
                  <div
                    className={`member-balance ${owesYou ? "positive" : youOwe ? "negative" : "neutral"}`}
                  >
                    {owesYou ? (
                      <>
                        <span>owes you</span>
                        <strong>{formatPaise(debt.amount)}</strong>
                      </>
                    ) : youOwe ? (
                      <>
                        <span>you owe</span>
                        <strong>{formatPaise(debt.amount)}</strong>
                      </>
                    ) : (
                      <span>settled</span>
                    )}
                  </div>
                  {(owesYou || youOwe) && (
                    <button
                      type="button"
                      className="icon-action"
                      disabled={Boolean(clearingKey) || settleBusy}
                      title={`Clear full ${formatPaise(debt.amount)} debt`}
                      onClick={() => {
                        clearIdemRef.current = createIdempotencyKey();
                        setConfirmClearKey(isConfirmingThis ? "" : key);
                      }}
                    >
                      {isClearingThis ? "…" : "✓"}
                    </button>
                  )}
                </div>

                {isConfirmingThis && debt && (
                  <div className="inline-confirm-row">
                    <span>
                      Clear {formatPaise(debt.amount)} ({debt.from} → {debt.to})?
                    </span>
                    <div className="button-container">
                      <button
                        type="button"
                        className="button button-primary button-sm"
                        disabled={isClearingThis}
                        onClick={() => handleClearDebt(debt)}
                      >
                        {isClearingThis ? "Clearing…" : "Confirm"}
                      </button>
                      <button
                        type="button"
                        className="button button-ghost button-sm"
                        disabled={isClearingThis}
                        onClick={() => setConfirmClearKey("")}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="group-actions">
        <div>
          <span className="eyebrow">Workspace</span>
          <strong>{props.isOwner ? "Owner controls" : "Your access"}</strong>
          <span>
            {props.isOwner
              ? allMembersSettled
                ? "All balances are settled. You can delete this group."
                : "Every member must settle to ₹0.00 before deleting this group."
              : canLeave
                ? "Your balance is settled, so you can leave this group."
                : "Settle or clear your remaining balances before leaving this group."}
          </span>
        </div>

        {confirmLifecycle ? (
          <div className="button-container">
            <button
              type="button"
              className="button button-danger"
              disabled={lifecycleBusy}
              onClick={handleLifecycleAction}
            >
              {lifecycleBusy
                ? props.isOwner
                  ? "Deleting…"
                  : "Leaving…"
                : props.isOwner
                  ? "Confirm delete"
                  : "Confirm leave"}
            </button>
            <button
              type="button"
              className="button button-ghost"
              disabled={lifecycleBusy}
              onClick={() => setConfirmLifecycle(false)}
            >
              Cancel
            </button>
          </div>
        ) : props.isOwner ? (
          <button
            type="button"
            className="button button-danger-ghost"
            disabled={!allMembersSettled || lifecycleBusy}
            title={
              !allMembersSettled
                ? "Every member must have a settled balance of ₹0.00 before deletion."
                : undefined
            }
            onClick={() => setConfirmLifecycle(true)}
          >
            Delete group
          </button>
        ) : (
          <button
            type="button"
            className="button button-ghost"
            disabled={!canLeave || lifecycleBusy}
            title={
              !canLeave
                ? "Settle or clear your remaining balances before leaving."
                : undefined
            }
            onClick={() => setConfirmLifecycle(true)}
          >
            Leave group
          </button>
        )}
      </div>
    </section>
  );
}

export default GroupUsers;
