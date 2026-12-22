import { Fragment, type ReactNode } from "react";
import { tidier } from "../lib/formats";
import {
  asked,
  type FieldSpec,
  type FormValue,
  type FormValues,
  hintOf,
  type Option,
} from "../lib/patch";
import { ColourField } from "./ColourPicker";
import { ContactField } from "./ContactField";
import { EntryField } from "./EntryField";
import { CheckField, CheckGroupField, SelectField, TextAreaField, TextField } from "./Field";
import { HostField, ItemField } from "./HostField";
import { LocationField } from "./LocationField";
import { OperatorField } from "./OperatorField";
import { PlannedLocationField } from "./PlannedLocationField";

interface FormFieldsProps {
  specs: readonly FieldSpec[];
  values: FormValues;
  onChange: (name: string, value: FormValue) => void;
  /** What is wrong with a field, by its name: the server's word, or the form's own. */
  errors?: Readonly<Record<string, string>>;
  /** A hint for a field that depends on the record, in place of the field's own. */
  hints?: Readonly<Record<string, string>>;
  /**
   * Something to read above a field, by its name: what applies before anything is
   * typed, such as the address a place inherits. It is shown while the field is.
   */
  notes?: Readonly<Record<string, ReactNode>>;
  disabled?: boolean;
  /** 0.9.33: what the form held when it last saved, if it has: see `savedAs` (P-397). */
  saved?: FormValues | undefined;
}

function grouped(options: readonly Option[]): ReactNode {
  const groups = new Map<string, Option[]>();
  for (const option of options) {
    const members = groups.get(option.group ?? "") ?? [];
    members.push(option);
    groups.set(option.group ?? "", members);
  }
  return [...groups].map(([group, members]) => {
    const choices = members.map((option) => (
      <option key={option.value} value={option.value}>
        {option.label}
      </option>
    ));
    return group === "" ? (
      choices
    ) : (
      <optgroup key={group} label={group}>
        {choices}
      </optgroup>
    );
  });
}

/**
 * 0.9.18: the options of a field that follow what the form holds now (P-321): for a
 * field of text, a list of them where it is given some, and undefined, a box of text,
 * where it is given none; for a choice, its options, which a blank shown as what it
 * stands for needs too. 0.9.27: for yes or no, those of the two it gives, as the intents a
 * disposition allows (P-384). Undefined for any other field.
 */
function followingList(spec: FieldSpec, values: FormValues): readonly Option[] | undefined {
  if (spec.kind === "tristate") return spec.optionsFrom?.(values);
  if (spec.kind !== "text" && spec.kind !== "choice") return undefined;
  if (spec.optionsFrom) return spec.optionsFrom(values);
  return spec.kind === "choice" && spec.blankAs ? (spec.options ?? []) : undefined;
}

/**
 * The inputs of a form, one for each field it is given, each labelled. A field with a
 * heading starts a new group under that heading.
 */
export function FormFields(props: FormFieldsProps) {
  const groups: Array<{ heading: string; specs: FieldSpec[] }> = [];
  for (const spec of props.specs) {
    // A field the form does not ask for, given what it holds now, is not shown; one that is
    // shown as text, to be read, is (P-251).
    if (!asked(spec, props.values) && spec.shownAs?.(props.values) === undefined) continue;
    const last = groups.at(-1);
    if (!last || spec.heading !== undefined)
      groups.push({ heading: spec.heading ?? "", specs: [spec] });
    else last.specs.push(spec);
  }
  return groups.map((group) => (
    <div className="field-group" key={group.specs[0]?.name ?? group.heading}>
      {group.heading && <h3>{group.heading}</h3>}
      <div className="fields">
        {group.specs.map((spec) => (
          <Fragment key={spec.name}>
            {props.notes?.[spec.name] !== undefined && (
              <div className="field-note">{props.notes[spec.name]}</div>
            )}
            {inputs({ ...props, specs: [spec] })}
          </Fragment>
        ))}
      </div>
    </div>
  ));
}

function inputs(props: FormFieldsProps): ReactNode {
  const { specs, values, onChange, errors, hints, disabled, saved } = props;
  return specs.map((spec) => {
    const { name, label, kind } = spec;
    const shown = spec.shownAs?.(values);
    if (shown !== undefined) {
      return (
        <div className="field" key={name} data-field={name} data-testid={`shown-${name}`}>
          <span className="field-label">{label}</span>
          <p className="field-value">{shown}</p>
        </div>
      );
    }
    const value = values[name];
    const extra = spec.hintFrom?.(values);
    const said = hintOf(spec, value, hints?.[name]);
    const hint = extra ? [said, extra].filter(Boolean).join(" ") : said;
    const shared = {
      label,
      name,
      error: errors?.[name],
      ...(hint === undefined ? {} : { hint }),
      ...(disabled === undefined ? {} : { disabled }),
    };
    const text = typeof value === "string" ? value : "";
    const more = {
      ...(spec.required === undefined ? {} : { required: spec.required }),
      ...(spec.maxLength === undefined ? {} : { maxLength: spec.maxLength }),
    };
    // 0.9.18: a list whose options follow another field, and a blank shown as what it
    // stands for: the country and the state of an address (P-321).
    const following = followingList(spec, values);
    if (following !== undefined) {
      return (
        <SelectField
          key={name}
          {...shared}
          {...(spec.required === undefined ? {} : { required: spec.required })}
          value={text === "" && spec.blankAs ? spec.blankAs.value : text}
          onChange={(next) => onChange(name, next)}
        >
          {spec.blank !== undefined && !spec.blankAs && <option value="">{spec.blank}</option>}
          {grouped(following)}
        </SelectField>
      );
    }
    switch (kind) {
      case "boolean":
        return (
          <CheckField
            key={name}
            {...shared}
            checked={value === true}
            onChange={(checked) => onChange(name, checked)}
          />
        );
      case "tristate":
        return (
          <SelectField
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
          >
            {(spec.blank !== undefined || text === "") && (
              <option value="">{spec.blank ?? "—"}</option>
            )}
            <option value="true">Yes</option>
            <option value="false">No</option>
          </SelectField>
        );
      case "choice":
        return (
          <SelectField
            key={name}
            {...shared}
            {...(spec.required === undefined ? {} : { required: spec.required })}
            value={text}
            onChange={(next) => onChange(name, next)}
          >
            {spec.blank !== undefined && <option value="">{spec.blank}</option>}
            {grouped(spec.options ?? [])}
          </SelectField>
        );
      case "set":
        return (
          <CheckGroupField
            key={name}
            {...shared}
            options={spec.options ?? []}
            value={Array.isArray(value) ? value : []}
            onChange={(next) => onChange(name, next)}
          />
        );
      case "contact":
        return (
          <ContactField
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
            known={spec.options ?? []}
            {...(spec.blank === undefined ? {} : { blank: spec.blank })}
          />
        );
      case "entry":
        return (
          <EntryField
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
            known={spec.options ?? []}
            {...(spec.blank === undefined ? {} : { blank: spec.blank })}
            {...(spec.exclude === undefined ? {} : { exclude: spec.exclude })}
            {...(spec.required === undefined ? {} : { required: spec.required })}
          />
        );
      case "host":
      case "item": {
        // 0.9.8: what an item runs on, and what it was seen on (P-250).
        const Picker = kind === "host" ? HostField : ItemField;
        return (
          <Picker
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
            known={spec.options ?? []}
            {...(spec.blank === undefined ? {} : { blank: spec.blank })}
            {...(spec.exclude === undefined ? {} : { exclude: spec.exclude })}
          />
        );
      }
      case "operator":
        return (
          <OperatorField
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
            known={spec.options ?? []}
            {...(spec.blank === undefined ? {} : { blank: spec.blank })}
          />
        );
      case "planned_location":
        return (
          <PlannedLocationField
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
            known={spec.options ?? []}
            {...(spec.blank === undefined ? {} : { blank: spec.blank })}
          />
        );
      case "location":
        return (
          <LocationField
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
            known={spec.options ?? []}
            {...(spec.blank === undefined ? {} : { blank: spec.blank })}
          />
        );
      case "colour":
        // 0.9.13: the grid of 64, the slider of 32 and the text box, as one value (P-285).
        return (
          <ColourField
            key={name}
            {...shared}
            value={text}
            onChange={(next) => onChange(name, next)}
            sample={spec.sample?.(values) ?? ""}
            {...(spec.sampleAs === undefined ? {} : { sampleAs: spec.sampleAs })}
          />
        );
      case "longtext":
      case "lines":
        return (
          <TextAreaField
            key={name}
            {...shared}
            {...more}
            value={text}
            onChange={(next) => onChange(name, next)}
          />
        );
      default:
        return (
          <TextField
            key={name}
            {...shared}
            {...more}
            type={kind === "date" ? "date" : kind === "moment" ? "datetime-local" : "text"}
            {...(kind === "integer" ? { inputMode: "numeric" as const } : {})}
            {...(kind === "decimal" ? { inputMode: "decimal" as const } : {})}
            {...(kind === "text" && spec.format
              ? { tidy: tidier(spec.format), savedAs: saved && String(saved[name]) }
              : {})}
            autoComplete="off"
            value={text}
            onChange={(next) => onChange(name, next)}
          />
        );
    }
  });
}
