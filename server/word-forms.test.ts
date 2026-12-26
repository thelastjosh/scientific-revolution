/**
 * Which words the matcher takes for the same one. When you add a rule to `word-forms.ts`, add a family it should bring
 * together and a pair it might confuse.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runRulesV01 } from "./matchmaking/modules/rules-v0.1";
import { splitWords, wordForm } from "./matchmaking/word-forms";

const lines = (text: string) => text.trim().split("\n").map((line) => line.trim().split(/\s+/));

const FAMILIES = lines(`
  translate translates translated translating translation translations translator translators
  garden gardens gardening gardener
  mend mends mended mending
  tune tunes tuned tuning tuner
  build builds building builder built
  plan plans planned planning planner
  bake baking baker bakers
  donate donated donating donation donations
  organize organise organizing organising organizer organisation organization
  install installing installer installation
  collect collection collector
  supply supplies supplier
  assess assessor assessment
  perform performer performance
  supervise supervisor supervision
  account accounts accountant accountancy
  photograph photography photographer photographic
  biology biologist
  qualify qualified qualification
  music musical musician
  organ organs organist
  story stories
  box boxes
  teach taught teaching teacher
  child children
  shelf shelves
  carpentry carpenter
  maintain maintenance
  cycle cycling cyclist
  survey surveys surveyor
`);

test("the forms of a word are one word", () => {
  for (const family of FAMILIES) {
    const keys = new Set(family.map(wordForm));
    assert.equal(keys.size, 1, `${family.join(" ")}: ${Array.from(keys).join(" ")}`);
  }
});

const LOOK_ALIKES = lines(`
  organ organize
  general generate
  post poster
  market marketing
  box boxing
  bank banking
  house housing
  park parking
  plan plane
  plan plant
  car care
  cut cute
  number numb
  summer sum
  letter let
  flower flow
  counter count
  corner corn
  cater cat
  custom customer
  rat ration
  state station
  state statement
  fact factor
  public publication
  temple template
  import important
  depart department
  audit audition
  universe university
  mother moth
  hop hope
  form former
  office officer
  ski sky
  physician physics
  foundation found
`);

test("words that only look alike stay apart", () => {
  for (const [one, other] of LOOK_ALIKES) assert.notEqual(wordForm(one!), wordForm(other!), `${one} and ${other}`);
});

test("accents and capitals make no difference, and other alphabets are read", () => {
  const same = (one: string, other: string) => assert.deepEqual(splitWords(one), splitWords(other));
  same("Português", "portugues");
  same("STRASSE", "straße");
  same("Übersetzung", "ubersetzung");
  same("ΜΕΤΆΦΡΑΣΗ ΤΊΤΛΟΣ", "μεταφραση τιτλος");
  same("Ёлка", "елка");
  same("مُتَرْجِم", "مترجم");
  assert.deepEqual(splitWords("Перевод, листовки и книги"), ["перевод", "листовки", "книги"]);
  assert.deepEqual(splitWords("अनुवाद और लेखन"), ["अनुवाद", "लेखन"], "the vowel signs stay");
  assert.deepEqual(splitWords("번역 경험"), ["번역", "경험"]);
  assert.ok(splitWords("把健康手册翻译成阿拉伯语").includes("翻译"), "words without spaces between them");
  assert.ok(splitWords("แปลเอกสารสำหรับโรงเรียน").includes("สำหรับ"), "the Thai vowel stays in one piece");
  assert.equal(wordForm("الترجمة"), wordForm("ترجمة"));
});

function decide(title: string, description: string, profiles: Record<string, string>) {
  return runRulesV01({
    moduleId: "rules-v0.1",
    task: { id: "T-1", title, description, organizationId: null, ownerUserId: "owner" },
    candidates: Object.entries(profiles).map(([userId, bio]) => ({
      userId, bio, email: `${userId}@example.org`, firstName: userId, lastName: "Example", skillMarkdown: null, organizationIds: [],
    })),
    excludedUserIds: [],
    context: { submittedAt: "2026-12-26T00:00:00.000Z" },
  });
}

test("someone is found in their own alphabet, and sharing only small words isn't enough", () => {
  const tasks: [string, string, string][] = [
    ["Перевод книги для библиотеки", "Перевод и редактура", "Готовлю для семьи"],
    ["Μετάφραση για το σχολείο", "Μετάφραση κειμένων", "Μαγειρεύω για φίλους"],
    ["ترجمة كتاب من أجل المدرسة", "الترجمة والتحرير", "أطبخ من أجل العائلة"],
  ];
  for (const [title, fits, doesNotFit] of tasks) {
    assert.equal(decide(title, "", { fits, doesNotFit }).proposedUserId, "fits", title);
  }
  assert.equal(decide("Перевод книги для библиотеки", "", { cook: "Готовлю для семьи" }).decision, "wait");
});

test("sharing only a small word isn't enough in other languages either", () => {
  const chance: [string, string][] = [
    ["Übersetzung für die Schule", "Ich koche für Freunde"],
    ["Não temos cozinheiro", "Eu não canto"],
    ["Más ayuda en el huerto", "Quiero aprender más"],
    ["Traduire même le titre", "Je chante quand même"],
    ["स्कूल के लिए अनुवाद", "परिवार के लिए खाना"],
    ["แปลหนังสือสำหรับโรงเรียน", "ทำอาหารสำหรับครอบครัว"],
    ["แปลเอกสารสำหรับโรงเรียน", "ทำอาหารสำหรับครอบครัว"],
  ];
  for (const [title, bio] of chance) assert.equal(decide(title, "", { ana: bio }).decision, "wait", `${title} | ${bio}`);
  assert.equal(decide("Repair a fur coat", "", { ana: "Fur and leather" }).decision, "propose", "fur isn't für");
  assert.equal(decide("स्कूल के लिए अनुवाद", "", { ana: "अनुवाद और लेखन" }).decision, "propose");
});

test("a very long word doesn't slow it down", () => {
  const started = performance.now();
  for (const word of ["a".repeat(50_000), "ing".repeat(17_000)]) decide("Paint the hall", word, { ana: word });
  const took = performance.now() - started;
  assert.ok(took < 500, `${Math.round(took)} ms`);
});

test("a task that says what it doesn't need isn't matched on that", () => {
  const profiles = { developer: "Web developer" };
  assert.equal(decide("Fold the programmes", "A web developer is needed.", profiles).decision, "propose");
  assert.equal(decide("Fold the programmes", "No web developer needed.", profiles).decision, "wait");
});

test("a driving licence isn't an offer to drive", () => {
  assert.equal(decide("Drive the minibus", "", { ana: "Clean driving licence" }).decision, "wait");
  assert.equal(decide("Drive the minibus", "", { ana: "I have a driver's license" }).decision, "wait");
  assert.equal(decide("Drive the minibus", "", { ana: "Driver with a licence" }).decision, "propose");
  assert.equal(decide("Drive the minibus", "", { ana: "Bus driver" }).decision, "propose");
  const lessons = "Help a refugee get a driving licence";
  assert.equal(decide(lessons, "", { ana: "Driving instructor" }).decision, "propose");
});

test("a long list of skills, one on each line, isn't asked for every task that names one", () => {
  const skills = "cooking pottery sewing guitar chess plumbing driving sailing knitting welding archery running drawing yoga fishing hiking painting singing baking origami juggling carpentry roofing tiling cycling swimming rowing filing typing coding".split(" ");
  const more = "falconry calligraphy beekeeping astronomy photography dancing climbing skating".split(" ");
  assert.equal(decide("Tile the shower room at the hostel", "", { ana: [...skills, ...more].join("\n") }).decision, "wait");
  assert.equal(decide("Tile the shower room at the hostel", "", { ana: skills.slice(20, 25).join("\n") }).decision, "propose");
});
