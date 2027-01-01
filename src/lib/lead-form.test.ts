import test from "node:test";
import assert from "node:assert/strict";
import {
  buildLeadAirtableFields,
  buildLeadRequestPayload,
  HOW_HEARD_OPTIONS,
  isAdultLearnerLead,
  LEAD_INSTRUMENTS,
  normalizeLeadPayload,
} from "./lead-form.ts";

test("LEAD_INSTRUMENTS has the 17 expected subjects", () => {
  assert.equal(LEAD_INSTRUMENTS.length, 17);
  assert.ok(LEAD_INSTRUMENTS.includes("Acoustic Guitar"));
  assert.ok(LEAD_INSTRUMENTS.includes("Voice"));
  assert.ok(LEAD_INSTRUMENTS.includes("Musical Theater (Voice)"));
});

test("HOW_HEARD_OPTIONS has the 6 expected choices", () => {
  assert.deepEqual([...HOW_HEARD_OPTIONS], [
    "Referred by a friend",
    "Facebook",
    "Instagram",
    "Google",
    "Print Advertising",
    "Other",
  ]);
});

test("buildLeadRequestPayload copies student name into parent name for 'me'", () => {
  const payload = buildLeadRequestPayload({
    lessonFor: "me",
    studentFirstName: "  Maya ",
    studentLastName: " Rivera ",
    dob: "1996-04-12",
    subjects: ["Acoustic Guitar", "Voice"],
    parentFirstName: "Ignored",
    parentLastName: "Parent",
    parentEmail: " maya@example.com ",
    parentPhone: "305-555-2345",
    hearAboutUs: "",
    notes: "",
  });

  assert.equal(payload.lessonFor, "me");
  assert.equal(payload.studentFirstName, "Maya");
  assert.equal(payload.studentLastName, "Rivera");
  assert.equal(payload.parentFirstName, "Maya");
  assert.equal(payload.parentLastName, "Rivera");
  assert.deepEqual(payload.subjects, ["Acoustic Guitar", "Voice"]);
  assert.equal(payload.hearAboutUs, "");
  assert.equal(payload.notes, "");
});

test("buildLeadRequestPayload keeps separate parent name for 'child'", () => {
  const payload = buildLeadRequestPayload({
    lessonFor: "child",
    studentFirstName: "Leo",
    studentLastName: "Gomez",
    dob: "2016-09-01",
    subjects: ["Drums"],
    parentFirstName: "Sofia",
    parentLastName: "Gomez",
    parentEmail: "sofia@example.com",
    parentPhone: "786-555-9876",
    hearAboutUs: "Google",
    notes: "Prefers afternoons",
  });

  assert.equal(payload.studentFirstName, "Leo");
  assert.equal(payload.parentFirstName, "Sofia");
  assert.equal(payload.parentLastName, "Gomez");
  assert.equal(payload.hearAboutUs, "Google");
  assert.equal(payload.notes, "Prefers afternoons");
});

test("normalizeLeadPayload fills parent name from student name for 'me' even if omitted", () => {
  const res = normalizeLeadPayload({
    lessonFor: "me",
    studentFirstName: "Alex",
    studentLastName: "Chen",
    dob: "1992-05-10",
    subjects: ["Keyboard", "Music Production", "Keyboard"],
    parentEmail: "alex@example.com",
    parentPhone: "305-555-4321",
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.data.parentFirstName, "Alex");
  assert.equal(res.data.parentLastName, "Chen");
  assert.equal(res.data.parentFullName, "Alex Chen");
  assert.deepEqual(res.data.subjects, ["Keyboard", "Music Production"]);
  assert.equal(res.data.subjectsList, "Keyboard, Music Production");
  assert.equal(res.data.hearAboutUs, "");
  assert.equal(res.data.notes, "");
});

test("normalizeLeadPayload accepts legacy single instrument string", () => {
  const res = normalizeLeadPayload({
    studentFirstName: "Sam",
    studentLastName: "Lee",
    dob: "2015-03-20",
    instrument: "Drums",
    parentFirstName: "Pat",
    parentLastName: "Lee",
    parentEmail: "pat@example.com",
    parentPhone: "305-555-4321",
  });

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.deepEqual(res.data.subjects, ["Drums"]);
});

test("normalizeLeadPayload rejects missing required fields or empty subjects", () => {
  const noSubjects = normalizeLeadPayload({
    lessonFor: "me",
    studentFirstName: "Alex",
    studentLastName: "Chen",
    dob: "1992-05-10",
    subjects: [],
    parentEmail: "alex@example.com",
    parentPhone: "305-555-4321",
  });
  assert.equal(noSubjects.ok, false);

  const noParentForChild = normalizeLeadPayload({
    lessonFor: "child",
    studentFirstName: "Leo",
    studentLastName: "Gomez",
    dob: "2016-09-01",
    subjects: ["Drums"],
    parentFirstName: "",
    parentLastName: "Gomez",
    parentEmail: "sofia@example.com",
    parentPhone: "786-555-9876",
  });
  assert.equal(noParentForChild.ok, false);

  const noEmail = normalizeLeadPayload({
    lessonFor: "me",
    studentFirstName: "Alex",
    studentLastName: "Chen",
    dob: "1992-05-10",
    subjects: ["Voice"],
    parentPhone: "305-555-4321",
  });
  assert.equal(noEmail.ok, false);
});

test("buildLeadAirtableFields maps shared fields and omits empty optional/removed fields", () => {
  const res = normalizeLeadPayload({
    lessonFor: "me",
    studentFirstName: "Maya",
    studentLastName: "Rivera",
    dob: "1996-04-12",
    subjects: ["Acoustic Guitar", "Voice"],
    parentEmail: "maya@example.com",
    parentPhone: "305-555-2345",
    hearAboutUs: "",
    notes: "",
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;

  const contactFields = buildLeadAirtableFields(res.data, {
    submittedAt: "2026-12-27T16:00:00.000Z",
  });
  assert.equal(contactFields.Name, "Maya Rivera");
  assert.equal(contactFields["Parent Name"], "Maya Rivera");
  assert.deepEqual(contactFields.Instruments, ["Acoustic Guitar", "Voice"]);
  assert.equal("Lesson Type" in contactFields, false);
  assert.equal("Years Experience" in contactFields, false);
  assert.equal("How Heard" in contactFields, false);
  assert.equal("Other Info" in contactFields, false);

  const trialFields = buildLeadAirtableFields(
    { ...res.data, hearAboutUs: "Instagram", notes: "Evenings only" },
    { submittedAt: "2026-12-27T16:00:00.000Z", lessonType: "Private Lessons" }
  );
  assert.equal(trialFields["Lesson Type"], "Private Lessons");
  assert.equal(trialFields["How Heard"], "Instagram");
  assert.equal(trialFields["Other Info"], "Evenings only");
});

test("isAdultLearnerLead treats \"me\" as an adult and uses the legacy check for \"child\" and legacy payloads", () => {
  assert.equal(
    isAdultLearnerLead(
      {
        lessonFor: "me",
        studentFirstName: "Maya",
        studentLastName: "Rivera",
        parentFirstName: "Maya",
        parentLastName: "Rivera",
      },
      16
    ),
    true
  );
  assert.equal(
    isAdultLearnerLead(
      {
        lessonFor: "child",
        studentFirstName: "Leo",
        studentLastName: "Gomez",
        parentFirstName: "Sofia",
        parentLastName: "Gomez",
      },
      10
    ),
    false
  );
  // "My child" is the default, so an adult who leaves it and enters their own
  // name in both places is still treated as an adult learner.
  assert.equal(
    isAdultLearnerLead(
      {
        lessonFor: "child",
        studentFirstName: "Maya",
        studentLastName: "Rivera",
        parentFirstName: "Maya",
        parentLastName: "Rivera",
      },
      30
    ),
    true
  );
  assert.equal(
    isAdultLearnerLead(
      {
        lessonFor: "child",
        studentFirstName: "Maya",
        studentLastName: "Rivera",
        parentFirstName: "Maya",
        parentLastName: "Rivera",
      },
      18
    ),
    true
  );
  assert.equal(
    isAdultLearnerLead(
      {
        studentFirstName: "Maya",
        studentLastName: "Rivera",
        parentFirstName: "Maya",
        parentLastName: "Rivera",
      },
      30
    ),
    true
  );
  assert.equal(
    isAdultLearnerLead(
      {
        studentFirstName: "Leo",
        studentLastName: "Gomez",
        parentFirstName: "Sofia",
        parentLastName: "Gomez",
      },
      10
    ),
    false
  );
});

test("buildLeadAirtableFields saves Lesson For using the form's wording", () => {
  const base = {
    studentFirstName: "Maya",
    studentLastName: "Rivera",
    dob: "1996-04-12",
    subjects: ["Piano"],
    parentFirstName: "Sofia",
    parentLastName: "Rivera",
    parentEmail: "maya@example.com",
    parentPhone: "305-555-2345",
    hearAboutUs: "",
    notes: "",
  };
  const cases = [
    { lessonFor: "me", expected: "Me" },
    { lessonFor: "child", expected: "My child" },
    { lessonFor: undefined, expected: undefined },
    { lessonFor: "unknown", expected: undefined },
  ];
  for (const item of cases) {
    const normalized = normalizeLeadPayload({ ...base, lessonFor: item.lessonFor });
    assert.equal(normalized.ok, true);
    if (!normalized.ok) continue;
    // Contact omits lessonType; the trial form supplies it.
    for (const options of [
      { submittedAt: "2026-12-31T12:00:00Z" },
      { submittedAt: "2026-12-31T12:00:00Z", lessonType: "Private Lessons" },
    ]) {
      const fields = buildLeadAirtableFields(normalized.data, options);
      assert.equal(fields["Lesson For"], item.expected);
      assert.equal(Object.hasOwn(fields, "Lesson For"), item.expected !== undefined);
    }
  }
});
