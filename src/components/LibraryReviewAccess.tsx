import { useEffect, useState } from "react";
import { api } from "../api";
import type { ReviewConnectionLabel } from "../types";

export function LibraryReviewAccess() {
  const [connections, setConnections] = useState<ReviewConnectionLabel[]>([]);
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api.libraryReviewAccess().then(({ connections }) => {
      if (active) setConnections(connections);
    }, () => {
      if (active) setError("Could not load assistant access. Reload Documents to try again.");
    });
    return () => { active = false; };
  }, []);

  async function revoke(connectionId: string) {
    setRevoking(true);
    setError(null);
    try {
      const { connections } = await api.revokeLibraryReviewAccess(connectionId);
      setConnections(connections);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not revoke library access.");
    } finally {
      setRevoking(false);
    }
  }

  if (connections.length === 0 && !error) return null;
  return <section className="review-access library__review-access" aria-labelledby="library-review-access">
    <h2 id="library-review-access">Assistants with access to all drafts</h2>
    {connections.length > 0 && <p className="sharing-note">These assistants can read and comment on all open drafts you can edit, including future drafts.</p>}
    {connections.map(({ id, label, clientLabel }) => <div className="review-connection" key={id}>
      <div><span>{label}</span>{clientLabel !== label && <small>{clientLabel}</small>}</div>
      <button className="button" disabled={revoking} aria-label={`Revoke library access for ${label}`} onClick={() => void revoke(id)}>
        Revoke library access
      </button>
    </div>)}
    {error && <p className="notice notice--error" role="alert">{error}</p>}
  </section>;
}
