import React, { useEffect, useMemo, useRef, useState } from "react";
import "../styles/add_expense.css";
import minus from "../assets/minus.svg";
import {
  createIdempotencyKey,
  formatPaise,
  paiseToInput,
  parseMoneyInput,
  splitEquallyInPaise,
} from "../utils/money";

export function UserPicker({ value, users, onChange, placeholder = "Select a member", disabled = false }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const close = (event) => {
      if (ref.current && !ref.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const selected = users.find((user) => user.username === value);
  return (
    <div className="user-picker" ref={ref}>
      <button
        type="button"
        disabled={disabled}
        className={`user-picker-trigger ${open ? "open" : ""}`}
        onClick={() => !disabled && setOpen((v) => !v)}
      >
        {selected ? (
          <>
            <span className="picker-avatar">{selected.username[0]?.toUpperCase()}</span>
            <span>
              <strong>{selected.username}</strong>
              <small>
                {selected.firstName} {selected.lastName}
              </small>
            </span>
          </>
        ) : (
          <span className="picker-placeholder">{placeholder}</span>
        )}
        <span className="picker-chevron">⌄</span>
      </button>
      {open && (
        <div className="user-picker-menu">
          {users.length === 0 ? (
            <div className="picker-empty">No members available.</div>
          ) : (
            users.map((user) => (
              <button
                type="button"
                key={user.username}
                className={`user-option ${user.username === value ? "selected" : ""}`}
                onClick={() => {
                  onChange(user.username);
                  setOpen(false);
                }}
              >
                <span className="picker-avatar">{user.username[0]?.toUpperCase()}</span>
                <span>
                  <strong>{user.username}</strong>
                  <small>
                    {user.firstName} {user.lastName}
                  </small>
                </span>
                {user.username === value && <span className="picker-check">✓</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function AddExpense(props) {
  const [isOpen, setIsOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [amount, setAmount] = useState("");
  const [lender, setLender] = useState(props.activeUser || "");
  const [borrowers, setBorrowers] = useState([{ username: "", amount: "" }]);
  const [automaticSplit, setAutomaticSplit] = useState(true);
  const [includePayer, setIncludePayer] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submittingRef = useRef(false);
  const idempotencyKeyRef = useRef(createIdempotencyKey());

  const resetIdempotencyKey = () => {
    idempotencyKeyRef.current = createIdempotencyKey();
  };

  useEffect(() => {
    if (props.activeUser) setLender((prev) => prev || props.activeUser);
  }, [props.activeUser]);

  const groupUsers = useMemo(
    () => (Array.isArray(props.groupUsers) ? props.groupUsers : []),
    [props.groupUsers],
  );
  const availableUsers = useMemo(
    () => groupUsers.filter((user) => user.username !== lender),
    [groupUsers, lender],
  );
  const availableUsernames = useMemo(
    () => new Set(availableUsers.map((user) => user.username)),
    [availableUsers],
  );

  // Auto-select the only other member in a 2-person group so paying for someone else is 1 click faster.
  useEffect(() => {
    if (availableUsers.length === 1) {
      setBorrowers((current) =>
        current.length === 1 && !current[0].username
          ? [{ ...current[0], username: availableUsers[0].username }]
          : current,
      );
    }
  }, [availableUsers]);

  const amountParsed = parseMoneyInput(amount);
  const amountInPaise = amountParsed.valid ? amountParsed.paise : 0;

  useEffect(() => {
    if (!automaticSplit) return;
    if (amountInPaise <= 0 || borrowers.length === 0) {
      setBorrowers((current) =>
        current.some((b) => b.amount !== "") ? current.map((b) => ({ ...b, amount: "" })) : current,
      );
      return;
    }

    const participantCount = includePayer ? borrowers.length + 1 : borrowers.length;
    const shares = splitEquallyInPaise(amountInPaise, participantCount);
    setBorrowers((current) =>
      current.map((borrower, index) => ({
        ...borrower,
        amount: paiseToInput(shares[index] ?? 0),
      })),
    );
  }, [amountInPaise, automaticSplit, includePayer, borrowers.length]);

  useEffect(() => {
    setBorrowers((current) =>
      current.map((borrower) =>
        borrower.username && !availableUsernames.has(borrower.username)
          ? { ...borrower, username: "" }
          : borrower,
      ),
    );
  }, [availableUsernames]);

  const parsedBorrowers = borrowers.map((b) => ({
    username: b.username,
    parsed: parseMoneyInput(b.amount),
  }));

  const validBorrowers = parsedBorrowers.every(
    (b) => availableUsernames.has(b.username) && b.parsed.valid,
  );
  const borrowerNames = borrowers.map((b) => b.username).filter(Boolean);
  const hasDuplicates = new Set(borrowerNames).size !== borrowerNames.length;
  const borrowerTotal = parsedBorrowers.reduce(
    (sum, item) => sum + (item.parsed.valid ? item.parsed.paise : 0),
    0,
  );
  const payerShare = Math.max(0, amountInPaise - borrowerTotal);
  const hasBorrowerSlots = borrowers.length < availableUsers.length;
  const canCreateExpense = groupUsers.length >= 2;
  const customMismatchWithoutPayer =
    !automaticSplit && !includePayer && amountInPaise > 0 && validBorrowers && borrowerTotal !== amountInPaise;

  const validationMessage = (() => {
    if (!isOpen || !canCreateExpense) return "";
    if (amount.trim() && !amountParsed.valid) return amountParsed.error;
    const invalidBorrowerMoney = parsedBorrowers.find(
      (b, idx) => borrowers[idx].amount.trim() && !b.parsed.valid,
    );
    if (invalidBorrowerMoney) return invalidBorrowerMoney.parsed.error;
    if (hasDuplicates) return "Each borrower can only be selected once.";
    if (borrowerTotal > amountInPaise && amountInPaise > 0) {
      return "Borrower shares cannot exceed the expense total.";
    }
    if (customMismatchWithoutPayer) {
      return `Assign the remaining ${formatPaise(amountInPaise - borrowerTotal)} to borrowers, or check "Include payer in split".`;
    }
    if (!validBorrowers && amountInPaise > 0) {
      return "Select each borrower and enter a positive share.";
    }
    return "";
  })();

  const canSubmit =
    !isSubmitting &&
    Boolean(title.trim()) &&
    Boolean(lender) &&
    amountParsed.valid &&
    validBorrowers &&
    !hasDuplicates &&
    borrowerTotal <= amountInPaise &&
    (includePayer || borrowerTotal === amountInPaise);

  function resetForm() {
    setTitle("");
    setAmount("");
    setLender(props.activeUser || "");
    setBorrowers([{ username: availableUsers.length === 1 ? availableUsers[0].username : "", amount: "" }]);
    setAutomaticSplit(true);
    setIncludePayer(true);
    setIsOpen(false);
    resetIdempotencyKey();
  }

  async function submitExpense(event) {
    if (event) event.preventDefault();
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      const created = await props.onClick(
        {
          title: title.trim(),
          lender,
          borrowers: parsedBorrowers.map((b) => [b.username, b.parsed.paise]),
          amount: amountInPaise,
        },
        idempotencyKeyRef.current,
      );
      if (created) resetForm();
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  function updateBorrower(index, field, value) {
    resetIdempotencyKey();
    if (field === "amount") setAutomaticSplit(false);
    setBorrowers((current) =>
      current.map((b, i) => (i === index ? { ...b, [field]: value } : b)),
    );
  }

  function addBorrower() {
    if (!hasBorrowerSlots || isSubmitting) return;
    resetIdempotencyKey();
    const selected = new Set(borrowers.map((b) => b.username));
    const next = availableUsers.find((u) => !selected.has(u.username));
    setBorrowers((current) => [...current, { username: next?.username || "", amount: "" }]);
  }

  function removeBorrower(index) {
    if (borrowers.length <= 1 || isSubmitting) return;
    resetIdempotencyKey();
    setBorrowers((current) => current.filter((_, i) => i !== index));
  }

  function assignRemainingToFirst() {
    if (amountInPaise <= 0 || borrowers.length === 0) return;
    resetIdempotencyKey();
    setAutomaticSplit(false);
    const otherSum = parsedBorrowers.slice(1).reduce((s, b) => s + (b.parsed.valid ? b.parsed.paise : 0), 0);
    const target = Math.max(0, amountInPaise - otherSum);
    setBorrowers((current) =>
      current.map((b, i) => (i === 0 ? { ...b, amount: paiseToInput(target) } : b)),
    );
  }

  return (
    <form onSubmit={submitExpense}>
      {isOpen && canCreateExpense && (
        <div className="overflow-container overflow-container-expand">
          <div className="expense-form-intro">
            <div>
              <span className="eyebrow">New transaction</span>
              <h3>Add a shared expense</h3>
              <p>Choose who paid, whether they share the cost, and each borrower&apos;s share.</p>
            </div>
            <div className="split-mode">
              <button
                type="button"
                disabled={isSubmitting}
                className={automaticSplit ? "active" : ""}
                onClick={() => {
                  resetIdempotencyKey();
                  setAutomaticSplit(true);
                }}
              >
                Equal split
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                className={!automaticSplit ? "active" : ""}
                onClick={() => {
                  resetIdempotencyKey();
                  setAutomaticSplit(false);
                }}
              >
                Custom
              </button>
            </div>
          </div>

          <div className="expense-form-grid">
            <label className="input-container">
              <header>Title</header>
              <input
                className="title-input"
                maxLength={50}
                disabled={isSubmitting}
                placeholder="e.g. Dinner"
                value={title}
                onChange={(e) => {
                  resetIdempotencyKey();
                  setTitle(e.target.value);
                }}
              />
            </label>
            <label className="input-container">
              <header>Amount</header>
              <div className="money-input">
                <span>₹</span>
                <input
                  className="amount-input"
                  type="number"
                  min="0.01"
                  max="1000000"
                  step="0.01"
                  disabled={isSubmitting}
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => {
                    resetIdempotencyKey();
                    setAmount(e.target.value);
                  }}
                />
              </div>
            </label>
            <div className="input-container full">
              <header>Paid by</header>
              <UserPicker
                value={lender}
                users={groupUsers}
                disabled={isSubmitting}
                onChange={(nextLender) => {
                  resetIdempotencyKey();
                  setLender(nextLender);
                }}
                placeholder="Select payer"
              />
              <label className="include-payer-toggle">
                <input
                  type="checkbox"
                  checked={includePayer}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    resetIdempotencyKey();
                    setIncludePayer(e.target.checked);
                  }}
                />
                <span>
                  Include payer ({lender || "payer"}) in split — uncheck if paid for someone else only
                </span>
              </label>
            </div>

            <div className="input-container full">
              <header>Split between (borrowers)</header>
              <div className="borrower-list">
                {borrowers.map((borrower, index) => (
                  <div className="borrower-container" key={index}>
                    <UserPicker
                      value={borrower.username}
                      disabled={isSubmitting}
                      users={availableUsers.filter(
                        (u) =>
                          u.username === borrower.username ||
                          !borrowers.some((b, i) => i !== index && b.username === u.username),
                      )}
                      onChange={(value) => updateBorrower(index, "username", value)}
                      placeholder="Select member"
                    />
                    <div className="money-input">
                      <span>₹</span>
                      <input
                        className="borrower-split"
                        type="number"
                        min="0.01"
                        max="1000000"
                        step="0.01"
                        disabled={isSubmitting}
                        placeholder="0.00"
                        value={borrower.amount}
                        onChange={(e) => updateBorrower(index, "amount", e.target.value)}
                      />
                    </div>
                    {borrowers.length > 1 && (
                      <button
                        type="button"
                        disabled={isSubmitting}
                        className="borrower-remove"
                        aria-label="Remove borrower"
                        onClick={() => removeBorrower(index)}
                      >
                        <img alt="" src={minus} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className="split-footer-row">
                <button
                  type="button"
                  className="add-borrower-button"
                  disabled={!hasBorrowerSlots || isSubmitting}
                  onClick={addBorrower}
                >
                  + Add another member
                </button>
                {amountInPaise > 0 && (
                  <span className="split-summary-pill">
                    Payer ({lender}): <strong>{formatPaise(payerShare)}</strong> · Others owe:{" "}
                    <strong>{formatPaise(borrowerTotal)}</strong>
                  </span>
                )}
              </div>
            </div>
          </div>

          {validationMessage && (
            <div className="group-members-msg">
              <span>{validationMessage}</span>
              {customMismatchWithoutPayer && (
                <button
                  type="button"
                  className="inline-link-btn"
                  onClick={assignRemainingToFirst}
                >
                  Assign full remaining to {borrowers[0]?.username}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      <div
        className={`add-expense-container ${isOpen ? "add-expense-container-expand" : ""} ${!canCreateExpense ? "add-expense-container-help" : ""}`}
      >
        <div className="button-container">
          <button
            type="button"
            disabled={!canCreateExpense || isSubmitting}
            title={canCreateExpense ? undefined : "Add another group member before creating an expense."}
            onClick={() => setIsOpen((open) => !open)}
            className="ge-button"
          >
            {isOpen ? "Close" : "Add Expense"}
          </button>
          {isOpen && (
            <button
              type="submit"
              disabled={!canSubmit || isSubmitting}
              className="ge-button primary"
            >
              {isSubmitting ? (
                <span className="btn-busy">
                  <span className="btn-spinner" /> Saving…
                </span>
              ) : (
                "Confirm Expense"
              )}
            </button>
          )}
        </div>
        {!canCreateExpense && (
          <p className="expense-help">Add at least one more group member to create an expense.</p>
        )}
      </div>
    </form>
  );
}

export default AddExpense;
