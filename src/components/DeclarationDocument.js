"use client";

// Full-page A4 declaration with or without the Parenthood ART Bank letterhead.
// "Without letterhead" keeps the same blank top and bottom space, so it can be printed on
// pre-printed letterhead paper. "Download PDF" opens the print dialog: choose "Save as PDF".
import { useEffect, useState } from "react";
import { DeclarationPaper } from "./DeclarationPaper";
import { Icon, Modal } from "./ui";

// The client's own A4 letterhead (converted from their PDF at 200 DPI): logo, address, waves and watermark.
const LETTERHEAD_IMAGE = "/assets/images/letterhead-a4.jpg";
const LETTERHEAD_KEY = "declarationLetterhead";

export function DeclarationSheet({ letterhead, ...paper }) {
  return (
    <div className={`decl-sheet ${letterhead ? "with-letterhead" : "no-letterhead"}`}>
      {letterhead && <img className="lh-page" src={LETTERHEAD_IMAGE} alt="" aria-hidden="true" />}
      <div className="decl-sheet-body"><DeclarationPaper {...paper} /></div>
    </div>
  );
}

const readChoice = () => {
  try { return localStorage.getItem(LETTERHEAD_KEY) !== "off"; } catch { return true; }
};

export function DeclarationDocumentModal({ onClose, title, ...paper }) {
  const [letterhead, setLetterhead] = useState(true);
  useEffect(() => { setLetterhead(readChoice()); }, []);
  const choose = value => {
    setLetterhead(value);
    try { localStorage.setItem(LETTERHEAD_KEY, value ? "on" : "off"); } catch { /* storage unavailable */ }
  };
  // The saved PDF is named after the declaration (browsers use the page title).
  const download = () => {
    const previous = document.title;
    document.title = `${paper.declaration?.declarationId || "declaration"}${letterhead ? "" : "-without-letterhead"}`;
    const restore = () => { document.title = previous; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
  };

  return (
    <Modal title={title || `Declaration ${paper.declaration?.declarationId || ""}`} className="decl-document-modal" onClose={onClose} footer={<>
      <div className="btn-group me-auto" role="group" aria-label="Letterhead">
        <button type="button" className={`btn ${letterhead ? "btn-primary" : "btn-outline-primary"}`} aria-pressed={letterhead} onClick={() => choose(true)}>With letterhead</button>
        <button type="button" className={`btn ${!letterhead ? "btn-primary" : "btn-outline-primary"}`} aria-pressed={!letterhead} onClick={() => choose(false)}>Without letterhead</button>
      </div>
      <button className="btn btn-light" type="button" onClick={onClose}>Close</button>
      <button className="btn btn-primary" type="button" onClick={download}><Icon name="download" className="me-1" />Download PDF</button>
    </>}>
      <div className="decl-sheet-frame"><DeclarationSheet letterhead={letterhead} {...paper} /></div>
      <p className="decl-download-hint small text-secondary mt-2 mb-0">In the print window, choose <strong>Save as PDF</strong> as the destination to download the file, or pick a printer to print it. {letterhead ? "Printed with the letterhead." : "Without letterhead: the top and bottom stay blank for pre-printed letterhead paper."}</p>
    </Modal>
  );
}
