import { useState } from 'react';
import { rpc } from '../api';
import { useAuth } from '../auth';
import { navigate } from '../router';
import { Button, Dialog, Field, errorText, useToast } from '../ui';

/** "Delete my data": a danger button and the type-DELETE confirmation. Used on Profile and Settings. */
export function DeleteMyData({ id = 'confirm-delete' }: { id?: string }) {
  const auth = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    if (busy) return;
    setOpen(false);
    setConfirm('');
    setError(null);
  }

  async function deleteAll() {
    setBusy(true);
    setError(null);
    try {
      await rpc('my_data_delete', { p_confirm: confirm });
      auth.signedOutElsewhere();
      navigate('/');
      toast('Your data has been deleted. Take care!', 'success');
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>Delete my data</Button>
      <Dialog open={open} onClose={close} title="Delete all your data?">
        <p>This permanently removes your profile, wishlist, groups, gift status, devices and analytics record.</p>
        <ul className="checklist small">
          <li>Groups you’re in before the draw simply lose you as a member.</li>
          <li>If a draw already happened, the organiser is asked to re-run it. They won’t be told it was you.</li>
          <li>Company-wide totals that were already counted stay as anonymous numbers.</li>
        </ul>
        <p>You can sign in again later as a brand-new user.</p>
        <Field id={id} label={<>Type <strong>DELETE</strong> to confirm</>} error={error}>
          <input id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </Field>
        <div className="row">
          <Button variant="danger" disabled={confirm !== 'DELETE'} loading={busy} onClick={deleteAll}>Delete everything</Button>
          <Button variant="ghost" onClick={close}>Keep my data</Button>
        </div>
      </Dialog>
    </>
  );
}
