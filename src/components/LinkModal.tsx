import { ModalBackdrop } from './ModalBackdrop';
import React, { useState } from 'react';
import { X } from 'lucide-react';
import { makeId, useSlateStore } from '../store';

export const LinkModal: React.FC = () => {
  const open = useSlateStore((s) => s.linkModalOpen);
  const boards = useSlateStore((s) => s.boards);
  const activeBoardId = useSlateStore((s) => s.activeBoardId);
  const viewport = useSlateStore((s) => s.viewport);
  const setLinkModalOpen = useSlateStore((s) => s.setLinkModalOpen);
  const addNode = useSlateStore((s) => s.addNode);

  const [tab, setTab] = useState<'web' | 'board'>('web');
  const [url, setUrl] = useState('https://');
  const [label, setLabel] = useState('');
  const [targetBoard, setTargetBoard] = useState('');

  if (!open) return null;

  const otherBoards = boards.filter((b) => b.id !== activeBoardId);
  const chosenBoard = otherBoards.some((b) => b.id === targetBoard)
    ? targetBoard
    : otherBoards[0]?.id || '';

  const getCenter = (): [number, number] => [
    Math.round((window.innerWidth / 2 - viewport.x) / viewport.scale - 130),
    Math.round((window.innerHeight / 2 - viewport.y) / viewport.scale - 55),
  ];

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const [x, y] = getCenter();
    if (tab === 'web') {
      let cleanUrl = url.trim();
      // "example.com" means https://example.com; only web links are allowed.
      if (!/^[a-z][a-z0-9+.-]*:/i.test(cleanUrl)) cleanUrl = `https://${cleanUrl.replace(/^\/+/, '')}`;
      if (!/^https?:\/\/[^\s/]+\.?[^\s]*$/i.test(cleanUrl) || cleanUrl === 'https://') {
        useSlateStore.getState().showToast('Enter a web address like example.com');
        return;
      }
      addNode({
        id: makeId('link'),
        type: 'link',
        x,
        y,
        width: 260,
        height: 110,
        url: cleanUrl,
        label: label.trim() || cleanUrl.replace(/^https?:\/\//, ''),
      });
    } else {
      if (!chosenBoard) return;
      addNode({
        id: makeId('board'),
        type: 'board',
        x,
        y,
        width: 240,
        height: 108,
        boardTarget: chosenBoard,
        label: label.trim() || otherBoards.find((b) => b.id === chosenBoard)?.name || chosenBoard,
      });
    }
    setUrl('https://');
    setLabel('');
    setTargetBoard('');
    setLinkModalOpen(false);
  };

  return (
    <ModalBackdrop label="Add a link" onClick={() => setLinkModalOpen(false)}>
      <form
        className="modal-card"
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-header">
          <div className="modal-tabs">
            <button
              type="button"
              className={tab === 'web' ? 'active' : ''}
              onClick={() => setTab('web')}
            >
              Web Link
            </button>
            <button
              type="button"
              className={tab === 'board' ? 'active' : ''}
              onClick={() => setTab('board')}
            >
              Slate Board
            </button>
          </div>
          <button
            type="button"
            aria-label="Close link dialog"
            className="icon-btn"
            onClick={() => setLinkModalOpen(false)}
          >
            <X size={15} />
          </button>
        </div>

        {tab === 'web' ? (
          <>
            <label htmlFor="link-url" className="field-label">URL</label>
            <input id="link-url"
              type="text"
              inputMode="url"
              required
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
            />
            <label htmlFor="link-title" className="field-label">Title (optional)</label>
            <input id="link-title"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Design doc, repo, reference..."
            />
          </>
        ) : otherBoards.length === 0 ? (
          <p className="modal-hint">Create another board in the sidebar to link to it.</p>
        ) : (
          <>
            <label htmlFor="link-board" className="field-label">Target Board</label>
            <select id="link-board"
              value={chosenBoard}
              onChange={(e) => setTargetBoard(e.target.value)}
            >
              {otherBoards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <label htmlFor="link-label" className="field-label">Label (optional)</label>
            <input id="link-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Defaults to board name"
            />
          </>
        )}

        <div className="modal-actions">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setLinkModalOpen(false)}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={tab === 'board' && otherBoards.length === 0}
          >
            Add Card
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
};
