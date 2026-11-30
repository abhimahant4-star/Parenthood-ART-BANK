"use client";

// Couple case form pieces shared by Couple Cases and the hospital My Stock "Map vial" window.
import { Field } from "./ui";

export const ID_TYPES = [{ value: "", label: "Select ID type" }, ...["Aadhaar", "Passport", "Voter ID", "Driving licence", "Other approved ID"].map(value => ({ value, label: value }))];
export const EMPTY_COUPLE_FORM = { hName: "", hType: "", hNumber: "", wName: "", wType: "", wNumber: "" };

export function PartnerFields({ prefix, title, form, setForm, setFile }) {
  const isAadhaar = form[`${prefix}Type`] === "Aadhaar";
  const fieldProps = { form, setForm };
  return (
    <>
      <h6 className="mb-3">{title}</h6>
      <div className="row g-3">
        <Field {...fieldProps} label="Full name" name={`${prefix}Name`} required />
        <Field {...fieldProps} label={<>Identity document type <span className="text-danger" title="Required for at least one partner">*</span></>} name={`${prefix}Type`} choices={ID_TYPES} />
        <Field {...fieldProps} label={<>Identity document number <span className="text-danger" title="Required for at least one partner">*</span></>} name={`${prefix}Number`} maxLength={isAadhaar ? 12 : 160} inputMode={isAadhaar ? "numeric" : "text"} pattern={isAadhaar ? "[0-9]{1,12}" : undefined} title={isAadhaar ? "Aadhaar numbers must contain no more than 12 digits." : undefined} />
        {setFile && (
          <div className="col-md-6">
            <label className="form-label" htmlFor={`${prefix}File`}>Identity document (optional, PDF/JPG/PNG, max 10 MB)</label>
            <input id={`${prefix}File`} type="file" className="form-control" accept=".pdf,.jpg,.jpeg,.png" onChange={event => setFile(event.target.files[0] || null)} />
          </div>
        )}
      </div>
    </>
  );
}

// Turns the form into { husband, wife } or returns an error message.
export function coupleFromForm(form) {
  const husband = { name: form.hName.trim(), idType: form.hType, idNumber: form.hNumber.trim() };
  const wife = { name: form.wName.trim(), idType: form.wType, idNumber: form.wNumber.trim() };
  if ([husband, wife].some(person => person.idType && !person.idNumber)) return { error: "Enter the document number for each selected ID type." };
  if ([husband, wife].some(person => person.idNumber && !person.idType)) return { error: "Select the ID type for each entered document number." };
  if (![husband, wife].some(person => person.idType && person.idNumber)) return { error: "Enter an ID type and number for at least one partner." };
  if ([husband, wife].some(person => person.idType === "Aadhaar" && person.idNumber && !/^\d{1,12}$/.test(person.idNumber))) return { error: "Aadhaar numbers must contain no more than 12 digits." };
  return { husband, wife };
}
