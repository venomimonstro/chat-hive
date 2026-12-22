'use client';
import '../../create.css';

import { FormEvent, useState } from 'react';
import { AppShell } from '../../../components/AppShell';
import { Button, Surface } from '../../../components/ui';
import { GroupPicker } from '../../../components/GroupPicker';
import { chatTool,type Group } from '../../../lib/api';

export default function NewGroupPage() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [members,setMembers]=useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const group = await chatTool<Group>('groups',{ title, description,members });
      window.location.replace(`/?chat=${group.chat_id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось создать группу');
      setSaving(false);
    }
  }

  return (
    <AppShell active="Чаты">
      <header className="screenHeader">
        <div><a href="/">← Чаты</a><h1>Новая группа</h1></div>
      </header>
      <div className="createPageBody">
        <Surface className="createFormCard">
          <form onSubmit={submit} className="createForm">
            <label>
              <span>Название</span>
              <input required minLength={2} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Например, Семья" />
            </label>
            <details className="optionalGroupDescription"><summary>Добавить описание</summary><label>
              <span className="srOnly">Описание</span>
              <textarea rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="О чём эта группа" />
            </label></details>
            <GroupPicker selected={members} onChange={setMembers} limit={9}/><p>До 10 человек вместе с вами.</p>
            {error ? <div className="authError" role="alert">{error}</div> : null}
            <Button className="groupCreateAction" type="submit" fullWidth disabled={saving || title.trim().length < 2}>{saving ? 'Создаём…' : 'Создать группу'}</Button>
          </form>
        </Surface>
      </div>
    </AppShell>
  );
}
