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
        <Field {...fieldProps} label="Full name" name={`${prefix}Name`} maxLength={160} />
        <Field {...fieldProps} label="Identity document type" name={`${prefix}Type`} choices={ID_TYPES} />
        <Field {...fieldProps} label="Identity document number" name={`${prefix}Number`} maxLength={isAadhaar ? 12 : 160} inputMode={isAadhaar ? "numeric" : "text"} pattern={isAadhaar ? "[0-9]{1,12}" : undefined} title={isAadhaar ? "Aadhaar numbers must contain no more than 12 digits." : undefined} />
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

// Shown above the two partners wherever a couple case is created.
export const COUPLE_FORM_HINT = "Fill in at least one partner completely: full name, ID type and ID number. The other partner is optional.";

// Turns the form into { husband, wife } or returns an error message.
// One partner must be complete; the other may be left empty. An ID type without a number is ignored.
export function coupleFromForm(form) {
  const partner = prefix => {
    const idNumber = form[`${prefix}Number`].trim();
    return { name: form[`${prefix}Name`].trim(), idType: idNumber ? form[`${prefix}Type`] : "", idNumber };
  };
  const husband = partner("h"), wife = partner("w");
  if ([husband, wife].some(person => person.idNumber && !person.idType)) return { error: "Select the ID type for each entered document number." };
  if (![husband, wife].some(person => person.idType && person.idNumber)) return { error: "Fill in at least one partner: full name, ID type and ID number." };
  if ([husband, wife].some(person => person.idNumber && !person.name)) return { error: "Enter the full name of the partner whose ID is given." };
  if ([husband, wife].some(person => person.idType === "Aadhaar" && person.idNumber && !/^\d{1,12}$/.test(person.idNumber))) return { error: "Aadhaar numbers must contain no more than 12 digits." };
  return { husband, wife };
}
