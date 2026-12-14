import React, { useRef, useState } from "react";
import "../styles/expense.css";
import { formatPaise, isSettlementExpense } from "../utils/money";

function Expense({ value, currentUser, onEdit, onDelete }) {
  const [expanded, setExpanded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const deletingRef = useRef(false);

  const isSettlement = isSettlementExpense(value);
  const isAuthor = value.author === currentUser;
  const recipient = value.borrowers[0]?.[0] || "";
  const isSettlementParticipant =
    isSettlement &&
    (value.lender === currentUser || value.borrowers.some(([name]) => name === currentUser));
  const canDelete = isSettlement ? isAuthor || isSettlementParticipant : isAuthor;

  const borrowerSum = value.borrowers.reduce((sum, [, amt]) => sum + Number(amt || 0), 0);
  const payerShare = Math.max(0, Number(value.amount || 0) - borrowerSum);
  const participantCount = value.borrowers.length + (payerShare > 0 ? 1 : 0);

  const summaryText = isSettlement
    ? `${value.lender} paid ${recipient}`
    : payerShare === 0
      ? `${value.lender} paid for ${value.borrowers.length === 1 ? recipient : `${value.borrowers.length} others`}`
      : `${value.lender} paid · ${participantCount} participant${participantCount === 1 ? "" : "s"}`;

  async function handleDelete() {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setIsDeleting(true);
    try {
      await onDelete(value._id);
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  }

  return (
    <article className="expense-card">
      <button
        type="button"
        className="expense-summary"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
      >
        <div className="expense-date">
          <span>{new Date(value.creationDatetime).toLocaleDateString(undefined, { month: "short" })}</span>
          <strong>{new Date(value.creationDatetime).getDate()}</strong>
        </div>
        <div className="expense-main">
          <div className="expense-title-row">
            <h3>{isSettlement ? `${value.lender} → ${recipient}` : value.title}</h3>
            {isSettlement && <span className="tag tag-neutral">Settlement</span>}
          </div>
          <p>{summaryText}</p>
        </div>
        <div className="expense-amount">{formatPaise(value.amount)}</div>
        <div className={`expense-chevron ${expanded ? "expanded" : ""}`}>⌄</div>
      </button>

      {expanded && (
        <div className="expense-details">
          <div className="expense-detail-head">
            <div>
              <span className="eyebrow">Paid by</span>
              <strong>{value.lender}</strong>
            </div>
            <div>
              <span className="eyebrow">{isSettlement ? "Recorded by" : "Added by"}</span>
              <strong>{value.author}</strong>
            </div>
          </div>

          <div className="expense-split-list">
            {isSettlement ? (
              <div className="expense-split-row">
                <span>
                  {value.lender} settled debt with {recipient}
                </span>
                <strong>{formatPaise(value.amount)}</strong>
              </div>
            ) : (
              <>
                {value.borrowers.map(([user, amount], index) => (
                  <div className="expense-split-row" key={`${user}-${index}`}>
                    <span>{user} owes</span>
                    <strong>{formatPaise(amount)}</strong>
                  </div>
                ))}
                <div className="expense-split-row muted">
                  <span>{value.lender} (payer&apos;s own share)</span>
                  <strong>{formatPaise(payerShare)}</strong>
                </div>
              </>
            )}
          </div>

          {canDelete && (
            <div className="expense-actions">
              {confirmDelete ? (
                <>
                  <span className="confirm-text">
                    {isSettlement ? "Undo this settlement?" : "Delete this expense?"}
                  </span>
                  <button
                    type="button"
                    className="button button-danger"
                    disabled={isDeleting}
                    onClick={handleDelete}
                  >
                    {isDeleting ? (
                      <span className="btn-busy">
                        <span className="btn-spinner" /> Removing…
                      </span>
                    ) : isSettlement ? (
                      "Undo"
                    ) : (
                      "Delete"
                    )}
                  </button>
                  <button
                    type="button"
                    className="button button-ghost"
                    disabled={isDeleting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  {!isSettlement && isAuthor && (
                    <button type="button" className="button button-secondary" onClick={() => onEdit(value)}>
                      Edit
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-danger-ghost"
                    onClick={() => setConfirmDelete(true)}
                  >
                    {isSettlement ? "Undo" : "Delete"}
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export default Expense;
