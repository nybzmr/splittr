import React, { useRef, useState } from "react";
import "../styles/profile.css";
import { apiPath } from "../api";

async function request(path, options, token) {
  const response = await fetch(apiPath(path), {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function Profile({ token, user, onClose, onUpdated }) {
  const [firstName, setFirstName] = useState(user.firstName || "");
  const [lastName, setLastName] = useState(user.lastName || "");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function save(event) {
    event.preventDefault();
    if (busyRef.current) return;

    if (!firstName.trim() || !lastName.trim()) {
      setMessage("First name and last name cannot be empty.");
      return;
    }
    if (password && password.length < 6) {
      setMessage("New password must have at least 6 characters.");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setMessage("");
    try {
      const payload = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
      };
      if (password) payload.password = password;

      const data = await request(
        "/auth/me",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
        token,
      );
      onUpdated(data.user);
    } catch (e) {
      setMessage(e.message);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card profile-modal">
        <div className="modal-header">
          <div>
            <span className="eyebrow">Account</span>
            <h3>Your profile</h3>
            <p>Update your name or password.</p>
          </div>
          <button type="button" className="icon-button" disabled={busy} onClick={onClose}>
            ×
          </button>
        </div>
        <form className="profile-body" onSubmit={save}>
          <div className="profile-identity">
            <div className="profile-avatar">{user.username[0]?.toUpperCase()}</div>
            <div>
              <strong>{user.username}</strong>
              <span>Username cannot be changed.</span>
            </div>
          </div>
          <div className="profile-grid">
            <label>
              First name
              <input
                value={firstName}
                disabled={busy}
                maxLength={30}
                onChange={(e) => setFirstName(e.target.value)}
                required
              />
            </label>
            <label>
              Last name
              <input
                value={lastName}
                disabled={busy}
                maxLength={30}
                onChange={(e) => setLastName(e.target.value)}
                required
              />
            </label>
          </div>
          <label>
            New password
            <input
              type="password"
              placeholder="Leave blank to keep current password"
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              maxLength={128}
            />
          </label>
          {message && <div className="inline-alert error">{message}</div>}
          <div className="modal-footer">
            <button type="button" className="button button-ghost" disabled={busy} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="button button-primary" disabled={busy}>
              {busy ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default Profile;
