import { X } from "lucide-react";
import { useState } from "react";
import {
  readPersonalWords,
  removePersonalWord,
  selectedSpellingLocale,
  setSelectedSpellingLocale,
  spellingLocaleLabel,
} from "../spelling/client";
import type { SpellingLocale } from "../spelling/types";

type Props = {
  onClose: () => void;
};

const LOCALES: SpellingLocale[] = ["en-US", "en-CA", "en-GB"];

export function SpellingSettings({ onClose }: Props) {
  const [locale, setLocale] = useState(() => selectedSpellingLocale(navigator.languages));
  const [words, setWords] = useState(() => readPersonalWords(locale));

  function changeLocale(next: SpellingLocale) {
    setSelectedSpellingLocale(next);
    setLocale(next);
    setWords(readPersonalWords(next));
  }

  function remove(word: string) {
    removePersonalWord(locale, word);
    setWords(readPersonalWords(locale));
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className="spelling-settings" role="dialog" aria-modal="true" aria-label="Spelling settings">
        <header>
          <div><span className="utility-label">On this device</span><h2>Spelling</h2></div>
          <button className="icon-button" onClick={onClose} aria-label="Close spelling settings"><X size={18} /></button>
        </header>
        <div className="spelling-settings__body">
          <label>
            <span>Dictionary</span>
            <select value={locale} onChange={(event) => changeLocale(event.target.value as SpellingLocale)}>
              {LOCALES.map((option) => (
                <option key={option} value={option}>{spellingLocaleLabel(option)}</option>
              ))}
            </select>
          </label>
          <p>Spellcheck runs entirely in your browser. Your writing is never sent to a spelling service.</p>
          <section>
            <span className="utility-label">Personal dictionary</span>
            {words.length === 0 ? (
              <p>No words added yet.</p>
            ) : (
              <ul>
                {words.map((word) => (
                  <li key={word}>
                    <span>{word}</span>
                    <button className="icon-button" onClick={() => remove(word)} aria-label={`Remove ${word} from personal dictionary`}><X size={14} /></button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}
