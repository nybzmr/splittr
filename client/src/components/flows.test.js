import React, { act } from "react";
import { createRoot } from "react-dom/client";
import AddExpense from "./add_expense";
import Expense from "./expense";
import GroupExpenses from "./group_expenses";
import GroupUsers from "./group_users";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function mount(element) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

test("AddExpense supports paying 100% for someone else only and blocks double-submit", async () => {
  let resolveSubmit;
  const onClick = jest.fn(
    () =>
      new Promise((resolve) => {
        resolveSubmit = resolve;
      }),
  );

  const users = [
    { username: "alice", firstName: "Alice", lastName: "A" },
    { username: "bob", firstName: "Bob", lastName: "B" },
  ];

  const view = mount(<AddExpense onClick={onClick} author="alice" activeUser="alice" groupUsers={users} />);

  const openBtn = view.container.querySelector(".ge-button");
  act(() => openBtn.click());

  const titleInput = view.container.querySelector(".title-input");
  const amountInput = view.container.querySelector(".amount-input");
  const includePayerCheckbox = view.container.querySelector('.include-payer-toggle input[type="checkbox"]');

  act(() => {
    setInputValue(titleInput, "Cab");
    setInputValue(amountInput, "100");
  });

  expect(view.container.querySelector(".borrower-split").value).toBe("50.00");

  act(() => {
    includePayerCheckbox.click();
  });
  expect(view.container.querySelector(".borrower-split").value).toBe("100.00");
  expect(view.container.textContent).toContain("Payer (alice): ₹0.00");

  const form = view.container.querySelector("form");
  const submitBtn = view.container.querySelector('button[type="submit"]');

  act(() => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(onClick).toHaveBeenCalledTimes(1);
  expect(onClick.mock.calls[0][0]).toEqual({
    title: "Cab",
    lender: "alice",
    borrowers: [["bob", 10000]],
    amount: 10000,
  });
  expect(typeof onClick.mock.calls[0][1]).toBe("string");
  expect(submitBtn.disabled).toBe(true);
  expect(submitBtn.textContent).toContain("Saving");

  await act(async () => {
    resolveSubmit(true);
  });

  view.unmount();
});

test("GroupUsers allows debtor to settle under Smart Split and prevents double-click settle", async () => {
  let resolveSettle;
  const onClick = jest.fn(
    () =>
      new Promise((resolve) => {
        resolveSettle = resolve;
      }),
  );

  const group = {
    activeUser: "charlie",
    debts: [
      { from: "bob", to: "alice", amount: 10000 },
      { from: "charlie", to: "bob", amount: 10000 },
    ],
    optimisedDebts: [{ from: "charlie", to: "alice", amount: 10000 }],
    userDebts: [
      { username: "alice", netDebt: -10000 },
      { username: "bob", netDebt: 0 },
      { username: "charlie", netDebt: 10000 },
    ],
    usersMinusActive: {
      users: [
        { username: "alice", firstName: "Alice", lastName: "A" },
        { username: "bob", firstName: "Bob", lastName: "B" },
      ],
      debts: {
        alice: { from: "charlie", to: "alice", amount: 10000 },
      },
    },
  };

  const view = mount(
    <GroupUsers
      group={group}
      isOptimised={true}
      onClick={onClick}
      onClearDebt={jest.fn()}
      onToggle={jest.fn()}
      onLeaveGroup={jest.fn()}
      onDeleteGroup={jest.fn()}
      isOwner={false}
    />,
  );

  expect(view.container.textContent).toContain("You owe alice ₹100.00");
  expect(view.container.querySelector(".icon-action")).not.toBeNull();

  const fullBtn = view.container.querySelector(".full-fill-btn");
  act(() => fullBtn.click());

  const settleForm = view.container.querySelector("form.settle-card");
  act(() => {
    settleForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    settleForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(onClick).toHaveBeenCalledTimes(1);
  expect(onClick.mock.calls[0][0]).toEqual({
    from: "charlie",
    to: "alice",
    amount: 10000,
    mode: "optimised",
  });

  await act(async () => {
    resolveSettle(true);
  });

  view.unmount();
});

test("GroupExpenses displays You are owed without a minus sign and EditExpenseForm supports adding borrowers", async () => {
  const onEdit = jest.fn(async () => true);
  const group = {
    activeUser: "alice",
    expenses: [
      {
        _id: "e1",
        kind: "expense",
        title: "Lunch",
        author: "alice",
        lender: "alice",
        borrowers: [["bob", 10000]],
        amount: 10000,
        creationDatetime: "2026-08-18T12:00:00.000Z",
      },
    ],
    users: [
      { username: "alice", firstName: "Alice", lastName: "A" },
      { username: "bob", firstName: "Bob", lastName: "B" },
      { username: "charlie", firstName: "Charlie", lastName: "C" },
    ],
    usersMinusActive: {
      outstandingBalance: -10000,
    },
  };

  const view = mount(
    <GroupExpenses
      group={group}
      onAddExpense={jest.fn()}
      onEdit={onEdit}
      onDeleteExpense={jest.fn()}
    />,
  );

  const chip = view.container.querySelector(".balance-chip");
  expect(chip.textContent).toContain("You are owed");
  expect(chip.textContent).toContain("₹100.00");
  expect(chip.textContent).not.toContain("-₹");

  // Expand expense and open Edit modal
  act(() => view.container.querySelector(".expense-summary").click());
  const editBtn = Array.from(view.container.querySelectorAll("button")).find(
    (b) => b.textContent === "Edit",
  );
  act(() => editBtn.click());

  const modal = view.container.querySelector(".modal-card");
  expect(modal).not.toBeNull();

  // Add second borrower (charlie) and click Equal split with includePayer unchecked (₹50 each)
  const addMemberBtn = modal.querySelector(".add-borrower-button");
  act(() => addMemberBtn.click());

  const equalBtn = Array.from(modal.querySelectorAll(".split-mode button")).find(
    (b) => b.textContent === "Equal split",
  );
  act(() => equalBtn.click());

  const modalForm = modal.querySelector("form");
  await act(async () => {
    modalForm.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(onEdit).toHaveBeenCalledTimes(1);
  expect(onEdit.mock.calls[0][0]).toEqual({
    _id: "e1",
    title: "Lunch",
    lender: "alice",
    amount: 10000,
    borrowers: [
      ["bob", 5000],
      ["charlie", 5000],
    ],
  });

  view.unmount();
});

test("Expense renders settlements clearly and lets involved parties undo", () => {
  const onDelete = jest.fn();
  const settlement = {
    _id: "s1",
    kind: "settlement",
    title: "SETTLEMENT",
    author: "bob",
    lender: "bob",
    borrowers: [["alice", 5000]],
    amount: 5000,
    creationDatetime: "2026-08-18T12:00:00.000Z",
  };

  const view = mount(
    <Expense value={settlement} currentUser="alice" onEdit={jest.fn()} onDelete={onDelete} />,
  );

  expect(view.container.textContent).toContain("bob → alice");
  expect(view.container.textContent).toContain("bob paid alice");
  act(() => view.container.querySelector(".expense-summary").click());
  expect(view.container.textContent).toContain("Undo");
  expect(view.container.textContent).not.toContain("Edit");

  view.unmount();
});
