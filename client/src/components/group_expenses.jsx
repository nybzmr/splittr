import React, { useEffect, useMemo, useRef, useState } from "react";
import "../styles/group_expenses.css";
import Expense from "./expense";
import AddExpense from "./add_expense";
import minus from "../assets/minus.svg";
import {
  formatPaise,
  paiseToInput,
  parseMoneyInput,
  splitEquallyInPaise,
} from "../utils/money";

function GroupExpenses(props) {
  const [editingExpense, setEditingExpense] = useState(null);
  const expenses = props.group.expenses;
  const balance = props.group.usersMinusActive.outstandingBalance;

  async function saveEdit(expense) {
    const saved = await props.onEdit(expense);
    if (saved) setEditingExpense(null);
    return saved;
  }

  return (
    <section className="panel expenses-panel">
      <div className="panel-header">
        <div>
          <span className="eyebrow">Group ledger</span>
          <h2>Expenses</h2>
          <p>Every shared expense and settlement in one place.</p>
        </div>
        <div
          className={`balance-chip ${balance > 0 ? "negative" : balance < 0 ? "positive" : "neutral"}`}
        >
          <span>{balance > 0 ? "You owe" : balance < 0 ? "You are owed" : "Settled"}</span>
          <strong>{formatPaise(balance)}</strong>
        </div>
      </div>

      <AddExpense
        onClick={props.onAddExpense}
        author={props.group.activeUser}
        groupUsers={props.group.users}
        activeUser={props.group.activeUser}
      />

      {editingExpense && (
        <div className="edit-banner">
          <div>
            <strong>Editing expense</strong>
            <span>{editingExpense.title}</span>
          </div>
          <button className="button button-ghost" onClick={() => setEditingExpense(null)}>
            Cancel
          </button>
        </div>
      )}

      <div className="expense-list">
        {expenses.length === 0 ? (
          <div className="empty-state">
            <strong>No expenses yet</strong>
            <span>Add the first shared expense for this group.</span>
          </div>
        ) : (
          expenses.map((expense) => (
            <Expense
              value={expense}
              currentUser={props.group.activeUser}
              key={expense._id || expense.creationDatetime}
              onEdit={setEditingExpense}
              onDelete={props.onDeleteExpense}
            />
          ))
        )}
      </div>

      {editingExpense && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="modal-header">
              <div>
                <span className="eyebrow">Edit transaction</span>
                <h3>Update expense</h3>
              </div>
              <button className="icon-button" onClick={() => setEditingExpense(null)}>
                ×
              </button>
            </div>
            <EditExpenseForm
              key={editingExpense._id}
              expense={editingExpense}
              groupUsers={props.group.users}
              onSave={saveEdit}
              onCancel={() => setEditingExpense(null)}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function EditExpenseForm({ expense, groupUsers, onSave, onCancel }) {
  const initialBorrowerSum = expense.borrowers.reduce((sum, [, val]) => sum + Number(val || 0), 0);
  const [title, setTitle] = useState(expense.title);
  const [amount, setAmount] = useState(paiseToInput(expense.amount));
  const [lender, setLender] = useState(expense.lender);
  const [borrowers, setBorrowers] = useState(
    expense.borrowers.map(([username, value]) => ({ username, amount: paiseToInput(value) })),
  );
  const [automaticSplit, setAutomaticSplit] = useState(false);
  const [includePayer, setIncludePayer] = useState(initialBorrowerSum < expense.amount);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);

  const memberUsernames = useMemo(() => new Set(groupUsers.map((u) => u.username)), [groupUsers]);
  const allSelectableUsers = useMemo(() => {
    const list = [...groupUsers];
    const seen = new Set(list.map((u) => u.username));
    for (const candidate of [expense.lender, ...expense.borrowers.map(([u]) => u)]) {
      if (candidate && !seen.has(candidate)) {
        seen.add(candidate);
        list.push({ username: candidate, firstName: "Former", lastName: "member", former: true });
      }
    }
    return list;
  }, [groupUsers, expense]);

  const availableUsers = useMemo(
    () => allSelectableUsers.filter((u) => u.username !== lender),
    [allSelectableUsers, lender],
  );
  const availableUsernames = useMemo(
    () => new Set(availableUsers.map((u) => u.username)),
    [availableUsers],
  );

  const amountParsed = parseMoneyInput(amount);
  const total = amountParsed.valid ? amountParsed.paise : 0;

  useEffect(() => {
    if (!automaticSplit) return;
    if (total <= 0 || borrowers.length === 0) {
      setBorrowers((current) =>
        current.some((b) => b.amount !== "") ? current.map((b) => ({ ...b, amount: "" })) : current,
      );
      return;
    }
    const participantCount = includePayer ? borrowers.length + 1 : borrowers.length;
    const shares = splitEquallyInPaise(total, participantCount);
    setBorrowers((current) =>
      current.map((item, idx) => ({ ...item, amount: paiseToInput(shares[idx] ?? 0) })),
    );
  }, [total, automaticSplit, includePayer, borrowers.length]);

  useEffect(() => {
    setBorrowers((current) =>
      current.map((b) =>
        b.username && !availableUsernames.has(b.username) ? { ...b, username: "" } : b,
      ),
    );
  }, [availableUsernames]);

  const parsedBorrowers = borrowers.map((b) => ({
    username: b.username,
    parsed: parseMoneyInput(b.amount),
  }));
  const borrowerTotal = parsedBorrowers.reduce(
    (sum, item) => sum + (item.parsed.valid ? item.parsed.paise : 0),
    0,
  );
  const payerShare = Math.max(0, total - borrowerTotal);
  const hasDuplicates =
    new Set(borrowers.map((b) => b.username).filter(Boolean)).size !==
    borrowers.map((b) => b.username).filter(Boolean).length;
  const allBorrowersInGroup = borrowers.every((b) => memberUsernames.has(b.username));
  const lenderInGroup = memberUsernames.has(lender);
  const validBorrowers =
    borrowers.length > 0 &&
    parsedBorrowers.every((b) => availableUsernames.has(b.username) && b.parsed.valid);
  const customMismatchWithoutPayer =
    !automaticSplit && !includePayer && total > 0 && validBorrowers && borrowerTotal !== total;

  const errorMessage = (() => {
    if (amount.trim() && !amountParsed.valid) return amountParsed.error;
    const badShare = parsedBorrowers.find((b, i) => borrowers[i].amount.trim() && !b.parsed.valid);
    if (badShare) return badShare.parsed.error;
    if (!lenderInGroup || !allBorrowersInGroup) {
      return "Expenses referencing a departed member can only be kept or deleted, not saved with non-members.";
    }
    if (hasDuplicates) return "Each borrower can only be selected once.";
    if (borrowerTotal > total && total > 0) return "Borrower shares cannot exceed the expense total.";
    if (customMismatchWithoutPayer) {
      return `Assign remaining ${formatPaise(total - borrowerTotal)} or check "Include payer in split".`;
    }
    if (!validBorrowers) return "Select each borrower and enter a positive share.";
    return "";
  })();

  const valid =
    !isSaving &&
    Boolean(title.trim()) &&
    lenderInGroup &&
    allBorrowersInGroup &&
    amountParsed.valid &&
    validBorrowers &&
    !hasDuplicates &&
    borrowerTotal <= total &&
    (includePayer || borrowerTotal === total);

  const hasBorrowerSlots = borrowers.length < availableUsers.filter((u) => memberUsernames.has(u.username)).length;

  function update(index, field, value) {
    if (field === "amount") setAutomaticSplit(false);
    setBorrowers((current) =>
      current.map((item, i) => (i === index ? { ...item, [field]: value } : item)),
    );
  }

  function addBorrower() {
    if (!hasBorrowerSlots || isSaving) return;
    const selected = new Set(borrowers.map((b) => b.username));
    const next = availableUsers.find((u) => memberUsernames.has(u.username) && !selected.has(u.username));
    setBorrowers((current) => [...current, { username: next?.username || "", amount: "" }]);
  }

  function removeBorrower(index) {
    if (borrowers.length <= 1 || isSaving) return;
    setBorrowers((current) => current.filter((_, i) => i !== index));
  }

  async function submit(event) {
    event.preventDefault();
    if (!valid || savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      await onSave({
        _id: expense._id,
        title: title.trim(),
        lender,
        amount: total,
        borrowers: parsedBorrowers.map((b) => [b.username, b.parsed.paise]),
      });
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  }

  return (
    <form className="form-grid" onSubmit={submit}>
      <div className="split-mode edit-split-mode">
        <button
          type="button"
          disabled={isSaving}
          className={automaticSplit ? "active" : ""}
          onClick={() => setAutomaticSplit(true)}
        >
          Equal split
        </button>
        <button
          type="button"
          disabled={isSaving}
          className={!automaticSplit ? "active" : ""}
          onClick={() => setAutomaticSplit(false)}
        >
          Custom
        </button>
      </div>

      <label>
        Title
        <input
          value={title}
          disabled={isSaving}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={50}
        />
      </label>
      <label>
        Amount (₹)
        <input
          type="number"
          min="0.01"
          max="1000000"
          step="0.01"
          disabled={isSaving}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <label>
        Paid by
        <select value={lender} disabled={isSaving} onChange={(e) => setLender(e.target.value)}>
          {allSelectableUsers.map((u) => (
            <option key={u.username} value={u.username}>
              {u.username}
              {u.former ? " (former member)" : ""}
            </option>
          ))}
        </select>
      </label>

      <label className="include-payer-toggle">
        <input
          type="checkbox"
          checked={includePayer}
          disabled={isSaving}
          onChange={(e) => setIncludePayer(e.target.checked)}
        />
        <span>Include payer ({lender}) in split</span>
      </label>

      <div className="borrower-edit-block">
        <div className="form-label">Borrowers</div>
        {borrowers.map((b, i) => (
          <div className="borrower-edit-row" key={i}>
            <select
              value={b.username}
              disabled={isSaving}
              onChange={(e) => update(i, "username", e.target.value)}
            >
              <option value="">Select</option>
              {availableUsers
                .filter(
                  (u) =>
                    u.username === b.username ||
                    (!borrowers.some((other, idx) => idx !== i && other.username === u.username) &&
                      !u.former),
                )
                .map((u) => (
                  <option key={u.username} value={u.username}>
                    {u.username}
                    {u.former ? " (former member)" : ""}
                  </option>
                ))}
            </select>
            <input
              type="number"
              min="0.01"
              max="1000000"
              step="0.01"
              disabled={isSaving}
              value={b.amount}
              onChange={(e) => update(i, "amount", e.target.value)}
            />
            {borrowers.length > 1 && (
              <button
                type="button"
                disabled={isSaving}
                className="borrower-remove"
                aria-label="Remove borrower"
                onClick={() => removeBorrower(i)}
              >
                <img alt="" src={minus} />
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="add-borrower-button"
          disabled={!hasBorrowerSlots || isSaving}
          onClick={addBorrower}
        >
          + Add another member
        </button>
      </div>

      {errorMessage && <div className="inline-alert error">{errorMessage}</div>}

      <div className="modal-footer">
        <span className="form-helper">
          Payer: {formatPaise(payerShare)} · Borrowers: {formatPaise(borrowerTotal)} /{" "}
          {formatPaise(total)}
        </span>
        <div className="button-container">
          <button type="button" className="button button-ghost" disabled={isSaving} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="button button-primary" disabled={!valid || isSaving}>
            {isSaving ? (
              <span className="btn-busy">
                <span className="btn-spinner" /> Saving…
              </span>
            ) : (
              "Save changes"
            )}
          </button>
        </div>
      </div>
    </form>
  );
}

export default GroupExpenses;
