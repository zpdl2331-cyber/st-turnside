import { extension_settings, getContext } from "../../../extensions.js";
import { POPUP_TYPE, callGenericPopup } from "../../../popup.js";
import {
  saveSettingsDebounced,
  eventSource,
  event_types,
  chat,
  setExtensionPrompt,
  extension_prompt_types,
  extension_prompt_roles,
  getRequestHeaders,
} from "../../../../script.js";

const MODULE_NAME = "scene_drop";

const DEFAULT_SETTINGS = {
  enabled: true,
  autoDropOnGenerate: true,
  includePersonaTmi: false,
  showLabels: true,
  sfxEnabled: true,
  showInWandMenu: true,
  profileId: "",
  dropCount: 3,
  outputLang: "ko",
  archivesByChat: {},
};

// 런타임 상태
let currentDrops = [];
let queuedItems = [];
let activeConsumedIds = new Set();
let recentAngles = [];
let recentTitles = [];
let isStreamingDrops = false;
let activeDropController = null;
let activeCardItemId = null;
let sharedAudioCtx = null;

/* =========================================================
   확장 떡밥 앵글 풀 (총 54종 · 자석 예시 제거 · 장르/시대 범용)
   - CHAR_ANGLES (22종): 캐릭터 TMI (19) + 현장 발견 (3)
   - GAZE_ANGLES (10종): 캐릭터 시선 속 페르소나 (사칭 없음)
   - PERSONA_ANGLES (10종): 페르소나 본인 TMI (설정 ON일 때만)
   - WORLD_ANGLES (12종): 바깥세상 / 주변 생활감
   ========================================================= */
const CHAR_ANGLES = [
  {
    id: "occupational_reflex",
    category: "char",
    desc: "An involuntary reflex, posture, or habit from the character's main profession, training, or daily craft that slips out in an ordinary off-duty moment.",
  },
  {
    id: "practical_quirk",
    category: "char",
    desc: "A surprisingly clumsy, inefficient, or stubbornly old-fashioned way the character handles an everyday routine task.",
  },
  {
    id: "object_backstory",
    category: "char",
    desc: "A worn or oddly specific personal belonging the character carries or keeps nearby, and the grounded personal reason they refuse to replace it.",
  },
  {
    id: "spending_logic",
    category: "char",
    desc: "A strangely inconsistent personal standard in how the character spends money, time, or effort—frugal about one thing, unexpectedly picky or generous about another.",
  },
  {
    id: "rest_ritual",
    category: "char",
    desc: "A particular routine or odd condition the character relies on to unwind, fall asleep, wake up, or reset after a taxing day.",
  },
  {
    id: "unspoken_rule",
    category: "char",
    desc: "A tiny, self-imposed rule or mild superstition the character quietly follows without ever explaining it aloud.",
  },
  {
    id: "petty_rivalry",
    category: "char",
    desc: "A ridiculously minor everyday nuisance, competition, or petty annoyance the character gets unexpectedly stubborn or grumpy about.",
  },
  {
    id: "unexpected_skill",
    category: "char",
    desc: "A small, mundane side-skill or oddly specific pocket of knowledge the character picked up earlier in life that rarely comes up.",
  },
  {
    id: "colleague_anecdote",
    category: "char",
    desc: "A brief, amusing reputation or minor recurring joke about the character among their acquaintances, coworkers, or peers.",
  },
  {
    id: "recent_mishap",
    category: "char",
    desc: "A harmless, slightly awkward little mishap or miscalculation from the character's recent off-screen day that they tried to play off smoothly.",
  },
  {
    id: "sensory_preference",
    category: "char",
    desc: "A specific, grounded preference or aversion regarding a texture, temperature, sound, scent, or lighting shaped by their actual lifestyle.",
  },
  {
    id: "organization_chaos",
    category: "char",
    desc: "The contrast between what the character keeps meticulously orderly and the one hidden corner, drawer, pocket, or list that is pure chaos.",
  },
  {
    id: "record_peek",
    category: "char",
    desc: "One amusingly revealing entry in the character's personal notes, schedule, ledger, or reminders appropriate to their era and occupation.",
  },
  {
    id: "past_habit_echo",
    category: "char",
    desc: "A lingering everyday habit left over from an earlier chapter of the character's upbringing or past life that still surfaces unconsciously.",
  },
  {
    id: "soft_spot",
    category: "char",
    desc: "An unexpected, non-romantic soft spot—an animal, craft, season, or ordinary fixture of daily life—that subtly lowers the character's guard.",
  },
  {
    id: "diet_or_fuel",
    category: "char",
    desc: "A realistic, character-specific quirk in how they eat, drink, or stay fueled during busy or quiet hours, grounded in their actual region and background.",
  },
  {
    id: "social_blindspot",
    category: "char",
    desc: "One ordinary social trend, common pastime, or everyday topic the character is hilariously clueless or out of touch about.",
  },
  {
    id: "hidden_effort",
    category: "char",
    desc: "A quiet piece of behind-the-scenes maintenance, preparation, or practice the character puts in regularly while acting like it takes zero effort.",
  },
  {
    id: "memory_trigger",
    category: "char",
    desc: "A small everyday detail or sensory cue that unexpectedly pulls up a vivid, grounded memory from the character's past.",
  },
  {
    id: "scene_trace",
    category: "scene",
    desc: "A tangible, lived-in physical trace left on an everyday object in the current space that tells a small, concrete story about what happened here earlier.",
  },
  {
    id: "scene_detail_clue",
    category: "scene",
    desc: "A subtle, concrete detail on something nearby (a faded mark, a misplaced tool, a scribbled margin) that rewards noticing and invites a natural remark.",
  },
  {
    id: "scene_contrast",
    category: "scene",
    desc: "One amusingly out-of-place everyday item sitting in the current environment, with a practical or funny story for how it ended up there.",
  },
];

// 👀 캐릭터 시선 속 페르소나 (페르소나 사칭 절대 금지 — 오직 캐릭터 내면의 관찰·기억·착각·태도)
const GAZE_ANGLES = [
  {
    id: "gaze_memorized",
    category: "gaze",
    desc: "A tiny, concrete detail about the user's persona (a preference, pattern, or past remark) that the character quietly memorized and accounts for without ever admitting it.",
  },
  {
    id: "gaze_misread",
    category: "gaze",
    desc: "A funny or endearing minor misunderstanding the character privately holds about the user's persona's mood or intent—existing purely inside the character's own head.",
  },
  {
    id: "gaze_weakness",
    category: "gaze",
    desc: "A subtle reaction, tone, or ordinary expression of the user's persona that quietly disarms the character far more than they would ever admit.",
  },
  {
    id: "gaze_quiet_prep",
    category: "gaze",
    desc: "Something small the character arranged, adjusted, or left within easy reach specifically with the user's persona in mind, pretending it was mere coincidence.",
  },
  {
    id: "gaze_mental_label",
    category: "gaze",
    desc: "A private, slightly wry way the character mentally describes one of the user's persona's recurring traits—never spoken aloud.",
  },
  {
    id: "gaze_quiet_check",
    category: "gaze",
    desc: "A tiny, mundane inconvenience or snag the character habitually checks or smooths over ahead of time so the user's persona doesn't have to bother with it.",
  },
  {
    id: "gaze_guessed_tell",
    category: "gaze",
    desc: "A slight tell the character is convinced gives away when the user's persona is tired, distracted, or hiding amusement—even if the character is only half-right.",
  },
  {
    id: "gaze_lingering_moment",
    category: "gaze",
    desc: "A brief, unremarkable moment from an earlier interaction with the user's persona that the character still recalls unexpectedly clearly.",
  },
  {
    id: "gaze_secret_respect",
    category: "gaze",
    desc: "Something understated about the user's persona that the character secretly respects or finds surprisingly steadying, in their own unsentimental way.",
  },
  {
    id: "gaze_double_standard",
    category: "gaze",
    desc: "A minor everyday annoyance the character would immediately shut down from anyone else, yet quietly lets slide without comment when it involves the user's persona.",
  },
];

// 🫧 페르소나 본인 TMI / 소소한 발견 (includePersonaTmi === true일 때만 사용)
const PERSONA_ANGLES = [
  {
    id: "persona_belonging",
    category: "persona",
    desc: "A relatable, era-appropriate stray item currently sitting in the user persona's bag, coat pocket, or personal belongings with a small everyday story behind it.",
  },
  {
    id: "persona_small_luck",
    category: "persona",
    desc: "A tiny, mundane stroke of minor luck or mildly comical inconvenience the user's persona ran into earlier today.",
  },
  {
    id: "persona_jinx",
    category: "persona",
    desc: "A light, relatable personal superstition or harmless recurring jinx the user's persona runs into during ordinary routines.",
  },
  {
    id: "persona_routine_quirk",
    category: "persona",
    desc: "A small everyday habit in how the user's persona tackles chores, organizes their things, or takes short breaks.",
  },
  {
    id: "persona_space_trace",
    category: "persona",
    desc: "A small personal item or everyday trace of the user's persona left in the current or character's space that now looks completely at home there.",
  },
  {
    id: "persona_errand_note",
    category: "persona",
    desc: "A half-forgotten tiny errand, minor plan, or small practical wish sitting at the back of the user persona's mind today.",
  },
  {
    id: "persona_mood_reset",
    category: "persona",
    desc: "A simple, grounded little thing that reliably lifts the user persona's mood or helps them reset on an ordinary day.",
  },
  {
    id: "persona_passing_interest",
    category: "persona",
    desc: "A harmless passing curiosity or minor everyday detail around town that recently caught the user persona's eye.",
  },
  {
    id: "persona_shared_echo",
    category: "persona",
    desc: "One subtle everyday phrasing, timing, or tiny habit that has quietly started rubbing off between the character and the user's persona.",
  },
  {
    id: "persona_local_opinion",
    category: "persona",
    desc: "A small, personal preference or quiet opinion the user's persona holds about a nearby spot, route, or everyday fixture in this setting.",
  },
];

const WORLD_ANGLES = [
  {
    id: "world_overheard",
    category: "world",
    desc: "A brief, amusingly out-of-context snippet of conversation from nearby passersby or locals fitting the exact setting and era.",
  },
  {
    id: "world_notice_board",
    category: "world",
    desc: "A quirky, grounded local flyer, posted notice, or public announcement appropriate to the exact neighborhood and time period.",
  },
  {
    id: "world_forum_chatter",
    category: "world",
    desc: "A lively, realistic post from a local community board, neighborhood forum, or regional rumor mill matching the exact setting and era, with 1-2 short replies.",
  },
  {
    id: "world_weather_shift",
    category: "world",
    desc: "A grounded little shift in local weather, seasonal air, or outdoor light right outside and how people around town are reacting to it.",
  },
  {
    id: "world_npc_distraction",
    category: "world",
    desc: "A brief, amusing glimpse of what an ordinary neighbor, passerby, or staff member nearby is currently preoccupied with.",
  },
  {
    id: "world_transit_hiccup",
    category: "world",
    desc: "A minor, slice-of-life street, traffic, or local transit quirk currently happening in this exact neighborhood and era.",
  },
  {
    id: "world_broadcast_snippet",
    category: "world",
    desc: "A short, grounded snippet from background local radio, TV, PA system, or period-accurate public call fitting the exact time and place.",
  },
  {
    id: "world_casual_ping",
    category: "world",
    desc: "A brief, casual, non-urgent note, ping, or update from an acquaintance, coworker, or local service authentic to the RP's exact region and era.",
  },
  {
    id: "world_local_gossip",
    category: "world",
    desc: "A harmless, humorous bit of local gossip or minor neighborhood spectacle making the rounds among locals today.",
  },
  {
    id: "world_venue_happening",
    category: "world",
    desc: "A trivial, entertaining little happening at a nearby local venue, market, café, or workplace authentic to the setting.",
  },
  {
    id: "world_seasonal_prep",
    category: "world",
    desc: "A small sign of an upcoming local event, seasonal change, or routine neighborhood upkeep visible just outside.",
  },
  {
    id: "world_street_sound",
    category: "world",
    desc: "A specific, vivid everyday sound drifting in from outside the room or street, hinting at a small slice-of-life moment just out of sight.",
  },
];

function pickRandomAngles(count, includePersonaTmi) {
  const pickFrom = (pool, n) => {
    if (n <= 0) return [];
    const fresh = pool.filter((a) => !recentAngles.includes(a.id));
    const source = fresh.length >= n ? fresh : pool;
    const shuffled = [...source].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, n);
  };

  const chosen = [];
  // 1) 바깥세상 1개 고정
  chosen.push(...pickFrom(WORLD_ANGLES, 1));

  // 2) 캐릭터 시선 속 페르소나 OR 페르소나 TMI 1개 배치
  const personaSidePool = includePersonaTmi
    ? [...GAZE_ANGLES, ...PERSONA_ANGLES]
    : [...GAZE_ANGLES];
  chosen.push(...pickFrom(personaSidePool, 1));

  // 3) 나머지 슬롯(1~2개)은 캐릭터 TMI / 현장 발견 (+ 페르소나 ON이면 섞어서)
  const remaining = count - chosen.length;
  const mainPool = includePersonaTmi
    ? [...CHAR_ANGLES, ...PERSONA_ANGLES, ...GAZE_ANGLES]
    : [...CHAR_ANGLES];
  const filteredMain = mainPool.filter((a) => !chosen.some((c) => c.id === a.id));
  chosen.push(...pickFrom(filteredMain, remaining));

  chosen.sort(() => Math.random() - 0.5);
  recentAngles = [...chosen.map((c) => c.id), ...recentAngles].slice(0, 20);
  return chosen;
}

/* =========================================================
   16x16 픽셀 도트 SVG 아이콘 세트 (34종)
   ========================================================= */
const PIXEL_ICONS = {
  coffee: `<rect x="3" y="6" width="8" height="7" fill="#d9a066"/><rect x="4" y="7" width="6" height="2" fill="#5c3a21"/><rect x="11" y="7" width="2" height="4" fill="#d9a066"/><rect x="11" y="8" width="1" height="2" fill="#232634"/><rect x="2" y="13" width="10" height="1" fill="#e6c8a8"/><rect x="5" y="3" width="1" height="2" fill="#cfd8ea"/><rect x="8" y="2" width="1" height="3" fill="#cfd8ea"/>`,
  drink: `<rect x="5" y="3" width="6" height="2" fill="#b8e1ff"/><rect x="5" y="5" width="6" height="5" fill="#f2a65a"/><rect x="6" y="10" width="4" height="1" fill="#b8e1ff"/><rect x="7" y="11" width="2" height="2" fill="#b8e1ff"/><rect x="5" y="13" width="6" height="1" fill="#b8e1ff"/>`,
  food: `<rect x="2" y="9" width="12" height="3" fill="#e8edf5"/><rect x="4" y="6" width="8" height="3" fill="#e8985e"/><rect x="5" y="5" width="6" height="1" fill="#f4c078"/><rect x="6" y="7" width="2" height="1" fill="#c95b42"/><rect x="9" y="7" width="2" height="1" fill="#6ab06e"/>`,
  phone: `<rect x="4" y="2" width="8" height="12" fill="#4f5d75"/><rect x="5" y="3" width="6" height="8" fill="#8ecae6"/><rect x="6" y="4" width="4" height="1" fill="#ffffff"/><rect x="6" y="6" width="3" height="1" fill="#d8f3ff"/><rect x="7" y="12" width="2" height="1" fill="#bfc8d8"/>`,
  letter: `<rect x="2" y="4" width="12" height="8" fill="#f4ead5"/><rect x="3" y="5" width="2" height="1" fill="#c9b79c"/><rect x="11" y="5" width="2" height="1" fill="#c9b79c"/><rect x="5" y="6" width="2" height="1" fill="#c9b79c"/><rect x="9" y="6" width="2" height="1" fill="#c9b79c"/><rect x="7" y="7" width="2" height="2" fill="#d65a5a"/>`,
  key: `<rect x="3" y="5" width="5" height="5" fill="#ffd166"/><rect x="4" y="6" width="3" height="3" fill="#232634"/><rect x="8" y="7" width="6" height="2" fill="#ffd166"/><rect x="10" y="9" width="1" height="2" fill="#ffd166"/><rect x="12" y="9" width="1" height="2" fill="#ffd166"/>`,
  cigarette: `<rect x="2" y="9" width="3" height="2" fill="#d98a4e"/><rect x="5" y="9" width="7" height="2" fill="#f0f0f0"/><rect x="12" y="9" width="2" height="2" fill="#ff6b4a"/><rect x="12" y="6" width="1" height="2" fill="#b8c1cc"/><rect x="13" y="4" width="1" height="2" fill="#b8c1cc"/>`,
  weapon: `<rect x="10" y="2" width="3" height="3" fill="#cfd8e3"/><rect x="8" y="4" width="3" height="3" fill="#cfd8e3"/><rect x="6" y="6" width="3" height="3" fill="#aeb9c7"/><rect x="4" y="8" width="4" height="2" fill="#d4a373"/><rect x="3" y="10" width="3" height="3" fill="#8d5b4c"/>`,
  window: `<rect x="3" y="2" width="10" height="12" fill="#7c5c43"/><rect x="4" y="3" width="8" height="10" fill="#6ea8d8"/><rect x="7" y="3" width="2" height="10" fill="#7c5c43"/><rect x="4" y="7" width="8" height="2" fill="#7c5c43"/><rect x="5" y="4" width="1" height="2" fill="#d9f0ff"/>`,
  bed: `<rect x="2" y="6" width="2" height="7" fill="#8d6748"/><rect x="12" y="8" width="2" height="5" fill="#8d6748"/><rect x="4" y="8" width="8" height="3" fill="#8fa8d9"/><rect x="4" y="7" width="3" height="2" fill="#f2f4f8"/><rect x="2" y="11" width="12" height="1" fill="#6c4d35"/>`,
  bag: `<rect x="5" y="3" width="6" height="2" fill="#a67c52"/><rect x="6" y="4" width="4" height="1" fill="#232634"/><rect x="3" y="5" width="10" height="8" fill="#c69667"/><rect x="3" y="8" width="10" height="1" fill="#8f6239"/><rect x="7" y="8" width="2" height="2" fill="#ffd166"/>`,
  clock: `<rect x="4" y="3" width="8" height="10" fill="#d8dee9"/><rect x="3" y="4" width="10" height="8" fill="#d8dee9"/><rect x="5" y="4" width="6" height="8" fill="#2b3040"/><rect x="4" y="5" width="8" height="6" fill="#2b3040"/><rect x="7" y="5" width="1" height="3" fill="#ffd166"/><rect x="8" y="8" width="3" height="1" fill="#ff7b7b"/>`,
  book: `<rect x="3" y="3" width="10" height="10" fill="#6c8cd5"/><rect x="4" y="3" width="1" height="10" fill="#4b68ad"/><rect x="6" y="5" width="5" height="2" fill="#f4ead5"/><rect x="4" y="12" width="9" height="1" fill="#f4ead5"/>`,
  clothes: `<rect x="5" y="3" width="6" height="2" fill="#b892ff"/><rect x="3" y="4" width="3" height="4" fill="#b892ff"/><rect x="10" y="4" width="3" height="4" fill="#b892ff"/><rect x="5" y="5" width="6" height="8" fill="#9d74eb"/><rect x="7" y="3" width="2" height="2" fill="#232634"/>`,
  ring: `<rect x="5" y="6" width="6" height="6" fill="#ffd166"/><rect x="6" y="7" width="4" height="4" fill="#232634"/><rect x="7" y="4" width="2" height="2" fill="#8ef6ff"/>`,
  photo: `<rect x="3" y="3" width="10" height="11" fill="#f1f3f8"/><rect x="4" y="4" width="8" height="7" fill="#6fa3d8"/><rect x="5" y="8" width="3" height="3" fill="#5e9c76"/><rect x="8" y="7" width="3" height="4" fill="#4a7c5e"/><rect x="9" y="5" width="2" height="2" fill="#ffe082"/>`,
  car: `<rect x="4" y="5" width="8" height="3" fill="#e07a5f"/><rect x="2" y="8" width="12" height="3" fill="#e07a5f"/><rect x="5" y="6" width="6" height="2" fill="#bde0fe"/><rect x="4" y="11" width="2" height="2" fill="#3a3f4b"/><rect x="10" y="11" width="2" height="2" fill="#3a3f4b"/><rect x="12" y="9" width="2" height="1" fill="#ffe66d"/>`,
  door: `<rect x="4" y="2" width="8" height="12" fill="#9c6644"/><rect x="5" y="3" width="6" height="4" fill="#7f5539"/><rect x="5" y="8" width="6" height="5" fill="#7f5539"/><rect x="10" y="8" width="1" height="1" fill="#ffd166"/>`,
  music: `<rect x="7" y="3" width="5" height="2" fill="#ff9ebb"/><rect x="7" y="5" width="1" height="6" fill="#ff9ebb"/><rect x="11" y="5" width="1" height="5" fill="#ff9ebb"/><rect x="5" y="10" width="3" height="3" fill="#ff7aa2"/><rect x="9" y="9" width="3" height="3" fill="#ff7aa2"/>`,
  money: `<rect x="2" y="5" width="12" height="6" fill="#76c893"/><rect x="3" y="6" width="10" height="4" fill="#52b788"/><rect x="7" y="6" width="2" height="4" fill="#d8f3dc"/>`,
  med: `<rect x="3" y="4" width="10" height="9" fill="#f1f5f9"/><rect x="6" y="2" width="4" height="2" fill="#cbd5e1"/><rect x="7" y="6" width="2" height="5" fill="#ef476f"/><rect x="5" y="8" width="6" height="1" fill="#ef476f"/>`,
  gift: `<rect x="3" y="6" width="10" height="7" fill="#ff8fab"/><rect x="2" y="5" width="12" height="2" fill="#fb6f92"/><rect x="7" y="5" width="2" height="8" fill="#ffe5ec"/><rect x="5" y="3" width="2" height="2" fill="#ffe5ec"/><rect x="9" y="3" width="2" height="2" fill="#ffe5ec"/>`,
  person: `<rect x="6" y="3" width="4" height="4" fill="#c7d2fe"/><rect x="4" y="8" width="8" height="5" fill="#94a3b8"/><rect x="5" y="7" width="6" height="1" fill="#94a3b8"/>`,
  crowd: `<rect x="3" y="4" width="3" height="3" fill="#a5b4fc"/><rect x="2" y="8" width="5" height="5" fill="#64748b"/><rect x="10" y="4" width="3" height="3" fill="#a5b4fc"/><rect x="9" y="8" width="5" height="5" fill="#64748b"/><rect x="6" y="3" width="4" height="4" fill="#e2e8f0"/><rect x="5" y="8" width="6" height="5" fill="#94a3b8"/>`,
  pet: `<rect x="4" y="4" width="2" height="2" fill="#f4a261"/><rect x="10" y="4" width="2" height="2" fill="#f4a261"/><rect x="4" y="6" width="8" height="6" fill="#f4a261"/><rect x="6" y="8" width="1" height="1" fill="#232634"/><rect x="9" y="8" width="1" height="1" fill="#232634"/><rect x="7" y="10" width="2" height="1" fill="#e76f51"/>`,
  rain: `<rect x="4" y="4" width="8" height="4" fill="#94a3b8"/><rect x="3" y="5" width="10" height="3" fill="#cbd5e1"/><rect x="4" y="10" width="1" height="3" fill="#60a5fa"/><rect x="7" y="9" width="1" height="3" fill="#60a5fa"/><rect x="10" y="10" width="1" height="3" fill="#60a5fa"/>`,
  sun: `<rect x="5" y="5" width="6" height="6" fill="#ffd166"/><rect x="7" y="2" width="2" height="2" fill="#ffd166"/><rect x="7" y="12" width="2" height="2" fill="#ffd166"/><rect x="2" y="7" width="2" height="2" fill="#ffd166"/><rect x="12" y="7" width="2" height="2" fill="#ffd166"/>`,
  moon: `<rect x="6" y="3" width="5" height="2" fill="#fde68a"/><rect x="4" y="5" width="4" height="6" fill="#fde68a"/><rect x="6" y="11" width="5" height="2" fill="#fde68a"/><rect x="11" y="4" width="1" height="1" fill="#ffffff"/>`,
  snow: `<rect x="7" y="2" width="2" height="12" fill="#bae6fd"/><rect x="2" y="7" width="12" height="2" fill="#bae6fd"/><rect x="4" y="4" width="2" height="2" fill="#e0f2fe"/><rect x="10" y="4" width="2" height="2" fill="#e0f2fe"/><rect x="4" y="10" width="2" height="2" fill="#e0f2fe"/><rect x="10" y="10" width="2" height="2" fill="#e0f2fe"/>`,
  news: `<rect x="2" y="3" width="12" height="10" fill="#e2e8f0"/><rect x="3" y="4" width="10" height="2" fill="#ef476f"/><rect x="3" y="7" width="4" height="4" fill="#64748b"/><rect x="8" y="7" width="5" height="1" fill="#475569"/><rect x="8" y="9" width="5" height="1" fill="#475569"/><rect x="8" y="11" width="3" height="1" fill="#475569"/>`,
  radio: `<rect x="11" y="2" width="1" height="4" fill="#cbd5e1"/><rect x="2" y="6" width="12" height="7" fill="#5c6b73"/><rect x="3" y="7" width="5" height="5" fill="#334155"/><rect x="9" y="7" width="4" height="2" fill="#9ef01a"/><rect x="9" y="10" width="2" height="2" fill="#cbd5e1"/>`,
  chat: `<rect x="2" y="3" width="12" height="8" fill="#93c5fd"/><rect x="4" y="11" width="2" height="2" fill="#93c5fd"/><rect x="4" y="5" width="8" height="1" fill="#1e293b"/><rect x="4" y="7" width="6" height="1" fill="#1e293b"/>`,
  rumor: `<rect x="2" y="4" width="9" height="6" fill="#c4b5fd"/><rect x="3" y="10" width="2" height="2" fill="#c4b5fd"/><rect x="6" y="7" width="8" height="5" fill="#f9a8d4"/><rect x="11" y="12" width="2" height="2" fill="#f9a8d4"/>`,
  sparkle: `<rect x="7" y="2" width="2" height="12" fill="#fde047"/><rect x="2" y="7" width="12" height="2" fill="#fde047"/><rect x="5" y="5" width="6" height="6" fill="#fef08a"/>`,
};

const ICON_KEYS = Object.keys(PIXEL_ICONS);

function renderPixelSvg(iconKey) {
  const key = PIXEL_ICONS[iconKey] ? iconKey : "sparkle";
  return `<svg class="sd-pixel-svg" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${PIXEL_ICONS[key]}</svg>`;
}

function getCategoryMeta(category) {
  if (category === "world") return { label: "📻 바깥세상", short: "📻 바깥", cls: "is-world" };
  if (category === "gaze") return { label: "👀 캐릭터 시선", short: "👀 시선", cls: "is-gaze" };
  if (category === "persona") return { label: "🫧 페르소나 TMI", short: "🫧 페르소나", cls: "is-persona" };
  if (category === "char") return { label: "🎭 캐릭터 TMI", short: "🎭 TMI", cls: "is-char" };
  return { label: "🔍 소소한 발견", short: "🔍 발견", cls: "is-scene" };
}

/* =========================================================
   설정 & 저장소 유틸
   ========================================================= */
function getSettings() {
  if (!extension_settings[MODULE_NAME]) {
    extension_settings[MODULE_NAME] = structuredClone(DEFAULT_SETTINGS);
  }
  const s = extension_settings[MODULE_NAME];
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    if (s[k] === undefined) {
      s[k] = typeof v === "object" && v !== null ? structuredClone(v) : v;
    }
  }
  return s;
}

function updateSetting(key, value) {
  const s = getSettings();
  s[key] = value;
  saveSettingsDebounced();
}

function getCurrentChatKey() {
  const ctx = getContext();
  return String(ctx?.chatId || ctx?.characterId || "default_chat");
}

function getChatArchive() {
  const s = getSettings();
  const key = getCurrentChatKey();
  if (!Array.isArray(s.archivesByChat[key])) {
    s.archivesByChat[key] = [];
  }
  return s.archivesByChat[key];
}

function saveItemToArchive(item) {
  const archive = getChatArchive();
  const existingIdx = archive.findIndex((a) => a.id === item.id);
  const record = {
    id: item.id,
    icon: item.icon,
    category: item.category,
    label: item.label,
    title: item.title,
    content: item.content,
    timestamp: Date.now(),
  };
  if (existingIdx !== -1) {
    archive[existingIdx] = record;
  } else {
    archive.unshift(record);
    if (archive.length > 40) archive.length = 40;
  }
  saveSettingsDebounced();
}

/* =========================================================
   Web Audio API 귀여운 뿅뿅 효과음 (피치 슬라이드 버블/팝)
   ========================================================= */
function playSfx(type = "click", pitchStep = 0) {
  const s = getSettings();
  if (!s.sfxEnabled) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
    if (sharedAudioCtx.state === "suspended") sharedAudioCtx.resume();

    const now = sharedAudioCtx.currentTime;
    const mult = Math.pow(1.14, Math.min(pitchStep, 3));

    const seq =
      type === "pop"
        ? [{ f0: 440 * mult, f1: 780 * mult, t: 0.0, d: 0.075, wave: "sine", vol: 0.095 }]
        : type === "drop"
        ? [
            { f0: 440, f1: 720, t: 0.0, d: 0.065, wave: "sine", vol: 0.09 },
            { f0: 560, f1: 920, t: 0.065, d: 0.07, wave: "sine", vol: 0.09 },
            { f0: 700, f1: 1180, t: 0.135, d: 0.095, wave: "sine", vol: 0.1 },
          ]
        : type === "pin"
        ? [
            { f0: 660, f1: 1046.5, t: 0.0, d: 0.075, wave: "sine", vol: 0.095 },
            { f0: 987.77, f1: 1480, t: 0.07, d: 0.11, wave: "triangle", vol: 0.085 },
          ]
        : type === "close"
        ? [{ f0: 640, f1: 350, t: 0.0, d: 0.065, wave: "sine", vol: 0.08 }]
        : [{ f0: 480, f1: 880, t: 0.0, d: 0.065, wave: "sine", vol: 0.095 }];

    for (const note of seq) {
      const osc = sharedAudioCtx.createOscillator();
      const gain = sharedAudioCtx.createGain();
      osc.type = note.wave || "sine";
      osc.frequency.setValueAtTime(note.f0, now + note.t);
      osc.frequency.exponentialRampToValueAtTime(note.f1, now + note.t + note.d);

      gain.gain.setValueAtTime(0.001, now + note.t);
      gain.gain.exponentialRampToValueAtTime(note.vol, now + note.t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.t + note.d);

      osc.connect(gain);
      gain.connect(sharedAudioCtx.destination);
      osc.start(now + note.t);
      osc.stop(now + note.t + note.d + 0.02);
    }
  } catch {
    // 무시
  }
}

/* =========================================================
   연결 프로필 호출 (확장 자체 스트리밍 + 비스트리밍 자동 폴백)
   ========================================================= */
function extractChunkInfo(item) {
  if (typeof item === "string") return { text: item, isDelta: true };
  if (!item || typeof item !== "object") return { text: "", isDelta: true };

  if (typeof item.choices?.[0]?.delta?.content === "string") {
    return { text: item.choices[0].delta.content, isDelta: true };
  }
  if (typeof item.choices?.[0]?.message?.content === "string") {
    return { text: item.choices[0].message.content, isDelta: false };
  }
  const geminiParts = item.candidates?.[0]?.content?.parts;
  if (Array.isArray(geminiParts)) {
    const t = geminiParts
      .filter((p) => !p.thought && typeof p.text === "string")
      .map((p) => p.text)
      .join("");
    return { text: t, isDelta: true };
  }
  if (typeof item.text === "string") {
    return { text: item.text, isDelta: false };
  }
  if (typeof item.content === "string") {
    return { text: item.content, isDelta: false };
  }
  if (Array.isArray(item.content)) {
    return { text: item.content.map((p) => p?.text || "").join(""), isDelta: false };
  }
  if (typeof item.message?.content === "string") {
    return { text: item.message.content, isDelta: false };
  }
  return { text: "", isDelta: true };
}

function mergeStreamText(accumulated, chunkText, isDelta) {
  if (!chunkText) return accumulated;
  if (!isDelta) {
    if (!accumulated) return chunkText;
    if (chunkText.length >= accumulated.length && chunkText.startsWith(accumulated)) {
      return chunkText;
    }
    if (accumulated.length > chunkText.length && accumulated.startsWith(chunkText)) {
      return accumulated;
    }
    return accumulated + chunkText;
  }
  if (accumulated.length >= 12 && chunkText.startsWith(accumulated)) {
    return chunkText;
  }
  return accumulated + chunkText;
}

async function callProfileStream({
  systemPrompt,
  userPrompt,
  maxTokens = 1400,
  temperature = 0.88,
  signal,
  onUpdate,
}) {
  const s = getSettings();
  if (!s.profileId) {
    throw new Error("연결 프로필이 선택되지 않았습니다.");
  }

  const ctx = getContext();
  const service = ctx?.ConnectionManagerRequestService;
  if (!service || typeof service.sendRequest !== "function") {
    throw new Error("ConnectionManagerRequestService를 찾을 수 없습니다.");
  }

  const safeMaxTokens = Math.max(Number(maxTokens) || 0, 4096);

  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];

  let res;
  try {
    res = await service.sendRequest(
      s.profileId,
      messages,
      safeMaxTokens,
      {
        stream: true,
        signal,
        extractData: true,
        includePreset: false,
        includeInstruct: false,
      },
      { temperature }
    );
  } catch (streamErr) {
    if (signal?.aborted) throw streamErr;
    res = await service.sendRequest(
      s.profileId,
      messages,
      safeMaxTokens,
      {
        stream: false,
        signal,
        extractData: true,
        includePreset: false,
        includeInstruct: false,
      },
      { temperature }
    );
  }

  if (typeof res === "function") {
    res = res();
  }

  let accumulated = "";
  if (res && typeof res === "object" && Symbol.asyncIterator in res) {
    for await (const chunk of res) {
      if (signal?.aborted) break;
      const { text, isDelta } = extractChunkInfo(chunk);
      if (!text) continue;
      const next = mergeStreamText(accumulated, text, isDelta);
      if (next !== accumulated) {
        accumulated = next;
        if (onUpdate) onUpdate(accumulated);
      }
    }
    return accumulated.trim();
  }

  const { text } = extractChunkInfo(res);
  accumulated = (text || "").trim();
  if (accumulated && onUpdate) onUpdate(accumulated);
  return accumulated;
}

/* =========================================================
   채팅 문맥 + 캐릭터 시트 + 작가의 노트 + 최근 5턴 수집
   ========================================================= */
function compactMessageText(raw, limit = 550) {
  const cleaned = String(raw || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= limit) return cleaned;
  // 긴 메시지는 앞부분(직전 반응) + 뒷부분(현재 상황/감정)을 함께 유지
  const headLen = Math.floor(limit * 0.42);
  const tailLen = limit - headLen - 5;
  return `${cleaned.slice(0, headLen)} ... ${cleaned.slice(-tailLen)}`;
}

function collectRecentContext() {
  const ctx = getContext();
  const list = Array.isArray(chat) ? chat : Array.isArray(ctx?.chat) ? ctx.chat : [];
  const recent = list
    .filter((m) => m && !m.is_system && typeof m.mes === "string" && m.mes.trim())
    .slice(-5);

  const charName = ctx?.name2 || "Character";
  const userName = ctx?.name1 || "User";

  const charObj =
    ctx?.characters && ctx?.characterId !== undefined
      ? ctx.characters[ctx.characterId]
      : null;

  const descParts = [];
  const rawDesc = String(charObj?.description || "").replace(/\s+/g, " ").trim();
  const rawPers = String(charObj?.personality || "").replace(/\s+/g, " ").trim();
  const rawScen = String(charObj?.scenario || "").replace(/\s+/g, " ").trim();
  if (rawDesc) descParts.push(rawDesc);
  if (rawPers && !rawDesc.includes(rawPers)) descParts.push(`Personality: ${rawPers}`);
  const charDesc = descParts.join(" | ").slice(0, 850);
  const scenarioDesc = rawScen.slice(0, 260);

  const personaDesc = String(ctx?.powerUserSettings?.persona_description || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 380);

  // 작가의 노트(Author's Note) / 현재 서사 요약 자동 수집
  const rawNote =
    ctx?.chatMetadata?.note_prompt ||
    document.getElementById("extension_floating_prompt")?.value ||
    "";
  const authorsNote = String(rawNote).replace(/\s+/g, " ").trim().slice(0, 420);

  const lines = recent.map((m) => {
    const speaker = m.is_user ? userName : m.name || charName;
    return `${speaker}: ${compactMessageText(m.mes, 550)}`;
  });

  return {
    charName,
    userName,
    charDesc,
    scenarioDesc,
    personaDesc,
    authorsNote,
    transcript: lines.join("\n"),
  };
}

/* =========================================================
   원샷 스트리밍 프롬프트 & 블록 파서
   ========================================================= */
function buildOneShotPrompts(contextData, chosenAngles, outputLang) {
  const isKo = outputLang === "ko";

  const slotSpec = chosenAngles
    .map((a, idx) => `${idx + 1}. [${a.category}] ${a.desc}`)
    .join("\n");

  const avoidBlock =
    recentTitles.length > 0
      ? `DO NOT repeat recent ideas: ${recentTitles.slice(0, 14).join(" / ")}`
      : "";

  const langRule = isKo
    ? [
        "- Write LABEL, TITLE, and BODY in natural, lively Korean (never stiff translationese).",
        "- For [char], [gaze], [persona], [scene] BODY: use crisp plain narrative Korean (평서체 반말: '~한다', '~했다', '~이다', '~곤 한다'), like a sharp novel footnote or RPG tooltip. NEVER use polite endings ('~합니다', '~해요', '~죠') or chatty endings ('~했어', '~지').",
        "- For [world] BODY: match the in-universe medium's own lively Korean voice (e.g. local board post + 1~2 short comments, overheard line, flyer, or broadcast voice).",
      ].join("\n")
    : "- Write LABEL, TITLE, and BODY in the same language as the recent chat, using crisp understated prose (or medium-native voice for [world]).";

  const systemPrompt = [
    `Create exactly ${chosenAngles.length} fun, bite-sized RP bonus discovery cards matching slots 1..${chosenAngles.length} in exact order.`,
    "Output ONLY the exact block format below—no intro, no markdown code fences, no extra commentary:",
    "",
    "===ITEM===",
    "ICON: <one allowed icon key>",
    "LABEL: <2~5 chars catchy tag>",
    "TITLE: <short fun title>",
    "BODY:",
    "<2~4 crisp concrete sentences (or 3~5 punchy lines for [world])>",
    "===END===",
    "",
    "SLOTS (follow exact order):",
    slotSpec,
    "",
    "STRICT QUALITY & CANON RULES:",
    "- NARRATIVE PRIORITY: Treat Recent Chat and Author's Note as the CURRENT canon truth. If the Character Profile describes a starting attitude (e.g. cold, guarded, stoic) that has visibly warmed up, softened, or evolved in Recent Chat or Author's Note, ALWAYS reflect the CURRENT developed dynamic rather than reverting to the starting sheet.",
    "- CHARACTER-SPECIFIC GROUNDING: Never write generic stock trivia that could fit any character. Derive every detail specifically from THIS character's occupation, era, background, lifestyle, and current scene—make different characters feel completely distinct.",
    "- NEVER write dull static scenery descriptions. Every card MUST reveal NEW, concrete, witty, endearing, or grounded details.",
    "- For [gaze]: stay strictly inside the character's own head/observations—NEVER puppet or invent unestablished actions/thoughts for the user persona.",
    "- NO random horror, NO creepy static radio clichés, NO sudden crisis unless the current scene is literally in combat.",
    "- TIMELINE SAFETY: Never predict or spoil the reply currently being generated.",
    "- STRICT LOCALIZATION: Even in Korean, NEVER slip in Korean-only apps, brands, or currency unless the RP is actually set in Korea. Use authentic local apps, brands, currencies, and media matching the RP's actual country, city, and era.",
    avoidBlock,
    "",
    `Allowed ICON keys: ${ICON_KEYS.join(", ")}`,
    langRule,
  ]
    .filter(Boolean)
    .join("\n");

  const userParts = [
    `Characters: ${contextData.charName} (Character) & ${contextData.userName} (User Persona)`,
  ];
  if (contextData.charDesc) userParts.push(`Character Profile (baseline): ${contextData.charDesc}`);
  if (contextData.scenarioDesc) userParts.push(`Setting/Scenario: ${contextData.scenarioDesc}`);
  if (contextData.personaDesc) userParts.push(`User Persona: ${contextData.personaDesc}`);
  if (contextData.authorsNote) {
    userParts.push(`Author's Note / Current Arc (HIGH PRIORITY): ${contextData.authorsNote}`);
  }
  userParts.push("", "Recent Chat (CURRENT TONE & RELATIONSHIP TRUTH):", contextData.transcript);

  return { systemPrompt, userPrompt: userParts.join("\n") };
}

function parseSingleBlock(blockText, slotIndex, chosenAngles, batchTs) {
  const cleaned = String(blockText || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```[\s\S]*?```/g, "")
    .trim();
  if (!cleaned) return null;

  const iconMatch = cleaned.match(/^\s*ICON\s*:\s*([a-zA-Z0-9_-]+)/im);
  const labelMatch = cleaned.match(/^\s*LABEL\s*:\s*(.+)$/im);
  const titleMatch = cleaned.match(/^\s*TITLE\s*:\s*(.+)$/im);
  const bodyMatch = cleaned.match(/^\s*BODY\s*:\s*([\s\S]+)$/im);

  const body = bodyMatch ? bodyMatch[1].trim() : "";
  if (!body) return null;

  const fallbackAngle = chosenAngles[slotIndex];
  const rawIcon = iconMatch ? iconMatch[1].trim().toLowerCase() : "sparkle";
  const icon = PIXEL_ICONS[rawIcon] ? rawIcon : "sparkle";
  const title = (titleMatch ? titleMatch[1] : labelMatch ? labelMatch[1] : "떡밥")
    .replace(/^["']|["']$/g, "")
    .trim();
  const rawLabel = (labelMatch ? labelMatch[1] : title)
    .replace(/^["']|["']$/g, "")
    .trim();
  const label = rawLabel.length > 6 ? rawLabel.slice(0, 6) : rawLabel;

  return {
    id: `sd_${batchTs}_${slotIndex}_${Math.random().toString(36).slice(2, 6)}`,
    icon,
    category: fallbackAngle?.category || "char",
    angle: fallbackAngle?.id || "",
    label: label || "떡밥",
    title: title || label || "떡밥",
    content: body,
    opened: false,
    entering: true,
  };
}

function extractBlocksFromBuffer(fullText, { includeIncompleteLast = false } = {}) {
  const text = String(fullText || "").replace(/<think>[\s\S]*?<\/think>/gi, "");
  const parts = text.split(/===\s*ITEM\s*===/i);
  if (parts.length <= 1) return [];

  const blocks = [];
  for (let i = 1; i < parts.length; i++) {
    const segment = parts[i];
    const endMatch = segment.match(/===\s*END\s*===/i);
    if (endMatch) {
      blocks.push(segment.slice(0, endMatch.index).trim());
    } else if (includeIncompleteLast || i < parts.length - 1) {
      blocks.push(segment.trim());
    }
  }
  return blocks;
}

/* =========================================================
   확실한 1회성 주입 (depth 0 즉시 등록 + 생성 완료 시 안전 소비)
   ========================================================= */
function applyExtensionPromptDepth0(text) {
  const fn =
    typeof setExtensionPrompt === "function"
      ? setExtensionPrompt
      : getContext()?.setExtensionPrompt;
  if (typeof fn !== "function") return;
  const pos = extension_prompt_types?.IN_CHAT ?? 1;
  const role = extension_prompt_roles?.SYSTEM ?? 0;
  // depth 0: 유저의 최신 메시지 바로 아래(최하단)에 배치해 반영률 극대화
  fn(MODULE_NAME, text, pos, 0, false, role);
}

function buildQueuedPromptBlock() {
  if (queuedItems.length === 0) return "";
  const bullets = queuedItems
    .map((it) => {
      const tag =
        it.category === "world"
          ? "Ambient/Outside World Cue"
          : it.category === "gaze"
          ? "Character's Private Perspective"
          : it.category === "persona"
          ? "Adopted Persona Detail"
          : it.category === "char"
          ? "Adopted Character Canon/TMI"
          : "Scene Detail";
      return `- [${tag}: ${it.title}] ${it.content}`;
    })
    .join("\n");

  return [
    "[TurnSide — Player-Selected Canon & Scene Cue for THIS Turn]",
    "The player explicitly selected the following detail(s) to be included in THIS reply.",
    "MANDATORY: Naturally incorporate or surface EACH item below at least once in this response—as a brief sensory/ambient beat, character action, inner thought, or passing dialogue/background detail—matching the current scene and tone seamlessly. Do NOT ignore it, and do NOT turn it into an awkward exposition dump:",
    bullets,
  ].join("\n");
}

function syncQueuedPrompt() {
  const s = getSettings();
  if (!s.enabled || queuedItems.length === 0) {
    applyExtensionPromptDepth0("");
    return;
  }
  applyExtensionPromptDepth0(buildQueuedPromptBlock());
}

function markQueuedAsConsuming() {
  const s = getSettings();
  if (!s.enabled || queuedItems.length === 0) return 0;
  syncQueuedPrompt();
  let newlyMarked = 0;
  for (const item of queuedItems) {
    if (!activeConsumedIds.has(item.id)) {
      activeConsumedIds.add(item.id);
      newlyMarked++;
    }
  }
  return newlyMarked;
}

function finalizeConsumedQueue() {
  if (activeConsumedIds.size === 0) return;
  queuedItems = queuedItems.filter((q) => !activeConsumedIds.has(q.id));
  activeConsumedIds.clear();
  syncQueuedPrompt();
  renderDock();
}

globalThis.sceneDropInterceptor = window.sceneDropInterceptor = async function (
  _chatArray,
  _contextSize,
  _abort,
  type
) {
  const s = getSettings();
  if (!s.enabled) return;
  if (type === "quiet" || type === "impersonate") return;
  // 비우지 않고 동기화 + 이번 생성 소비 대상으로만 표시 (실제 소비는 GENERATION_ENDED 시점)
  markQueuedAsConsuming();
};

function isItemQueued(id) {
  return queuedItems.some((q) => q.id === id);
}

function toggleQueueItem(item) {
  if (!item?.content) return false;
  const idx = queuedItems.findIndex((q) => q.id === item.id);
  if (idx !== -1) {
    queuedItems.splice(idx, 1);
    activeConsumedIds.delete(item.id);
    playSfx("close");
    syncQueuedPrompt();
    renderDock();
    return false;
  } else {
    queuedItems.push({
      id: item.id,
      category: item.category,
      title: item.title,
      content: item.content,
    });
    playSfx("pin");
    syncQueuedPrompt();
    renderDock();
    return true;
  }
}

/* =========================================================
   UI: 입력창 위 도트 드롭 바 (#sd_dock)
   ========================================================= */
function ensureDockElement() {
  let dock = document.getElementById("sd_dock");
  if (dock) return dock;

  dock = document.createElement("div");
  dock.id = "sd_dock";
  dock.className = "sd-hidden";

  const sendForm = document.getElementById("send_form");
  const formSheld = document.getElementById("form_sheld");
  if (formSheld && formSheld.parentNode) {
    formSheld.parentNode.insertBefore(dock, formSheld);
  } else if (sendForm && sendForm.parentNode) {
    sendForm.parentNode.insertBefore(dock, sendForm);
  } else {
    document.body.appendChild(dock);
  }
  return dock;
}

function renderDockLoading() {
  const dock = ensureDockElement();
  dock.classList.remove("sd-hidden");
  dock.innerHTML = `
    <div class="sd-dock-inner">
      <div class="sd-loading-pill">
        <span class="sd-loading-dot"></span>
        <span>떡밥 탐색 중...</span>
      </div>
    </div>
  `;
}

function hideDock() {
  const dock = document.getElementById("sd_dock");
  if (dock) {
    dock.classList.add("sd-hidden");
    dock.innerHTML = "";
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatCardText(str) {
  return escapeHtml(str)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/__(.+?)__/g, "<strong>$1</strong>")
    .replace(/(?<!\*)\*([^\s*][^*]*?[^\s*]|[^\s*])\*(?!\*)/g, "<em>$1</em>")
    .replace(/~~(.+?)~~/g, "<del>$1</del>");
}

function renderDock() {
  const s = getSettings();
  const dock = ensureDockElement();

  if (!s.enabled || (currentDrops.length === 0 && !isStreamingDrops)) {
    hideDock();
    return;
  }

  if (currentDrops.length === 0 && isStreamingDrops) {
    renderDockLoading();
    return;
  }

  dock.classList.remove("sd-hidden");
  const itemsHtml = currentDrops
    .map((item) => {
      const queued = isItemQueued(item.id);
      const catMeta = getCategoryMeta(item.category);
      const classes = [
        "sd-drop-item",
        catMeta.cls,
        item.entering ? "is-entering" : "",
        item.opened ? "is-opened" : "",
        queued ? "is-queued" : "",
      ]
        .filter(Boolean)
        .join(" ");

      item.entering = false;

      const badgeHtml = queued
        ? `<span class="sd-badge sd-badge-queued" title="다음 턴 반영 예약됨">📌</span>`
        : item.opened
        ? `<span class="sd-badge sd-badge-opened" title="확인함">✓</span>`
        : "";

      const labelHtml = s.showLabels
        ? `<span class="sd-label">${escapeHtml(item.label)}</span>`
        : "";

      return `
        <button type="button" class="${classes}" data-sd-id="${escapeHtml(item.id)}" title="${escapeHtml(item.title)}">
          <span class="sd-icon-orb">
            ${renderPixelSvg(item.icon)}
            ${badgeHtml}
          </span>
          ${labelHtml}
        </button>
      `;
    })
    .join("");

  const trailingHtml = isStreamingDrops
    ? `<span class="sd-mini-loading" title="나머지 떡밥 불러오는 중..."><span class="sd-loading-dot"></span></span>`
    : `<button type="button" class="sd-dock-close" id="sd_dock_close" title="이번 턴 아이콘 숨기기">×</button>`;

  dock.innerHTML = `
    <div class="sd-dock-inner">
      ${itemsHtml}
      ${trailingHtml}
    </div>
  `;

  dock.querySelectorAll(".sd-drop-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.getAttribute("data-sd-id");
      const found = currentDrops.find((d) => d.id === id);
      if (found) openDropCard(found);
    });
  });

  dock.querySelector("#sd_dock_close")?.addEventListener("click", () => {
    playSfx("close");
    hideDock();
  });
}

/* =========================================================
   UI: 아이콘 클릭 시 상세 바텀시트 카드 (0초 즉시 오픈!)
   ========================================================= */
function ensureCardBackdrop() {
  let backdrop = document.getElementById("sd_card_backdrop");
  if (backdrop) return backdrop;

  backdrop = document.createElement("div");
  backdrop.id = "sd_card_backdrop";
  backdrop.className = "sd-hidden";
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeDropCard();
  });
  document.body.appendChild(backdrop);
  return backdrop;
}

function closeDropCard() {
  activeCardItemId = null;
  const backdrop = document.getElementById("sd_card_backdrop");
  if (backdrop) backdrop.classList.add("sd-hidden");
}

function renderCardContent(item) {
  const backdrop = ensureCardBackdrop();
  const queued = isItemQueued(item.id);
  const catMeta = getCategoryMeta(item.category);
  const hasFavNote = Boolean(window.FavoriteNoteAPI?.isAvailable && typeof window.FavoriteNoteAPI.saveTurnSideItem === "function");
  const savedInFav = hasFavNote && Boolean(window.FavoriteNoteAPI.hasTurnSideItem?.(item.id));

  const isCanonType = item.category === "char" || item.category === "gaze" || item.category === "persona";
  const adoptLabel = isCanonType
    ? queued
      ? "✅ 다음 턴 채택됨 (취소)"
      : "📌 공식 설정으로 채택 (다음 턴)"
    : queued
    ? "✅ 다음 턴 배경 예약됨 (취소)"
    : "📌 다음 턴에 반영하기";

  backdrop.innerHTML = `
    <div class="sd-card-sheet" role="dialog" aria-modal="true">
      <div class="sd-card-head">
        <div class="sd-card-icon-wrap">${renderPixelSvg(item.icon)}</div>
        <div class="sd-card-title-wrap">
          <span class="sd-card-cat ${catMeta.cls}">${catMeta.label}</span>
          <div class="sd-card-title">${escapeHtml(item.title)}</div>
        </div>
      </div>
      <div class="sd-card-body">${formatCardText(item.content)}</div>
      <div class="sd-card-actions">
        <button type="button" class="sd-btn sd-btn-primary ${queued ? "is-queued" : ""}" id="sd_card_queue">
          ${adoptLabel}
        </button>
        ${
          hasFavNote
            ? `<button type="button" class="sd-btn sd-btn-fav ${savedInFav ? "is-saved" : ""}" id="sd_card_fav" title="${savedInFav ? "정실노트에서 보관 해제" : "정실노트에 영구 보관"}">${savedInFav ? "💌 보관됨" : "💌 보관"}</button>`
            : ""
        }
        <button type="button" class="sd-btn sd-btn-ghost" id="sd_card_copy" title="복사">📋</button>
        <button type="button" class="sd-btn sd-btn-ghost" id="sd_card_close">닫기</button>
      </div>
    </div>
  `;

  backdrop.classList.remove("sd-hidden");

  backdrop.querySelector("#sd_card_close")?.addEventListener("click", () => {
    playSfx("close");
    closeDropCard();
  });

  backdrop.querySelector("#sd_card_copy")?.addEventListener("click", async () => {
    if (!item.content) return;
    try {
      await navigator.clipboard.writeText(item.content);
      toastr?.success?.("클립보드에 복사했습니다.", "🫧 턴사이");
    } catch {
      toastr?.info?.("복사에 실패했습니다.", "🫧 턴사이");
    }
  });

  backdrop.querySelector("#sd_card_queue")?.addEventListener("click", () => {
    const nowQueued = toggleQueueItem(item);
    renderCardContent(item);
    if (nowQueued) {
      toastr?.success?.("다음 메시지를 보낼 때 자연스럽게 반영됩니다.", "🫧 턴사이");
    }
  });

  backdrop.querySelector("#sd_card_fav")?.addEventListener("click", () => {
    if (!window.FavoriteNoteAPI?.saveTurnSideItem) return;
    const already = Boolean(window.FavoriteNoteAPI.hasTurnSideItem?.(item.id));
    if (already) {
      window.FavoriteNoteAPI.removeTurnSideItem?.(item.id);
      playSfx("close");
      toastr?.info?.("정실노트 보관을 해제했습니다.", "🫧 턴사이 × 💌 정실노트");
    } else {
      const res = window.FavoriteNoteAPI.saveTurnSideItem(item);
      if (res?.ok) {
        playSfx("pin");
        toastr?.success?.(`💌 정실노트(${res.charName || "현재 캐릭터"})에 영구 보관했습니다!`, "🫧 턴사이 × 💌 정실노트");
      } else {
        toastr?.warning?.("현재 선택된 캐릭터가 없어 보관할 수 없습니다.", "🫧 턴사이");
      }
    }
    renderCardContent(item);
  });
}

function openDropCard(item) {
  playSfx("click");
  activeCardItemId = item.id;
  if (!item.opened) {
    item.opened = true;
    saveItemToArchive(item);
    renderDock();
  }
  renderCardContent(item);
}

/* =========================================================
   원샷 순차 스트리밍 드롭 실행 (GENERATION_STARTED 또는 수동)
   ========================================================= */
async function triggerSceneDrop({ manual = false } = {}) {
  const s = getSettings();
  if (!s.enabled) return;
  if (!s.profileId) {
    if (manual) toastr?.warning?.("먼저 🫧 턴사이 설정에서 연결 프로필을 선택해 주세요.", "🫧 턴사이");
    return;
  }

  const ctxData = collectRecentContext();
  if (!ctxData.transcript) {
    if (manual) toastr?.info?.("아직 대화가 없어서 떡밥을 뽑을 수 없어요.", "🫧 턴사이");
    return;
  }

  if (activeDropController) {
    activeDropController.abort();
  }
  activeDropController = new AbortController();
  const signal = activeDropController.signal;

  currentDrops = [];
  isStreamingDrops = true;
  closeDropCard();
  renderDockLoading();

  const count = Number(s.dropCount) === 4 ? 4 : 3;
  const chosenAngles = pickRandomAngles(count, Boolean(s.includePersonaTmi));
  const { systemPrompt, userPrompt } = buildOneShotPrompts(ctxData, chosenAngles, s.outputLang);
  const batchTs = Date.now();
  let emittedCount = 0;

  const consumeBlocks = (fullText, { finalPass = false } = {}) => {
    const rawBlocks = extractBlocksFromBuffer(fullText, { includeIncompleteLast: finalPass });
    let added = false;
    while (emittedCount < rawBlocks.length && currentDrops.length < count) {
      const parsed = parseSingleBlock(rawBlocks[emittedCount], currentDrops.length, chosenAngles, batchTs);
      emittedCount++;
      if (parsed) {
        currentDrops.push(parsed);
        playSfx("pop", currentDrops.length - 1);
        added = true;
      }
    }
    if (added) {
      renderDock();
    }
  };

  try {
    const finalRaw = await callProfileStream({
      systemPrompt,
      userPrompt,
      maxTokens: count === 4 ? 1600 : 1250,
      temperature: 0.88,
      signal,
      onUpdate: (acc) => {
        if (signal.aborted) return;
        consumeBlocks(acc, { finalPass: false });
      },
    });

    if (signal.aborted) return;

    consumeBlocks(finalRaw, { finalPass: true });
    isStreamingDrops = false;

    if (currentDrops.length === 0) {
      hideDock();
      if (manual) toastr?.warning?.("떡밥 형식을 불러오지 못했습니다. 다시 시도해 보세요.", "🫧 턴사이");
      return;
    }

    recentTitles = [...currentDrops.map((it) => it.title), ...recentTitles].slice(0, 18);
    renderDock();
  } catch (err) {
    if (signal.aborted) return;
    isStreamingDrops = false;
    console.error("[TurnSide] Stream drop failed:", err);
    if (currentDrops.length > 0) {
      renderDock();
    } else {
      hideDock();
      if (manual) {
        toastr?.error?.(`드롭 실패: ${err.message}`, "🫧 턴사이");
      }
    }
  }
}

/* =========================================================
   아카이브 모달 (초경량 유지)
   ========================================================= */
function formatTimeShort(ts) {
  try {
    const d = new Date(ts);
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${mm}/${dd} ${hh}:${mi}`;
  } catch {
    return "";
  }
}

async function openArchiveModal() {
  const wrap = document.createElement("div");
  wrap.className = "sd-archive-wrap";

  function renderList() {
    const archive = getChatArchive();
    const qCount = queuedItems.length;

    const cardsHtml =
      archive.length === 0
        ? `<div class="sd-empty">아직 이 채팅에서 열어본 떡밥이 없어요.<br/>메시지를 보내고 뜬 도트 아이콘을 눌러보세요!</div>`
        : archive
            .map((item) => {
              const queued = isItemQueued(item.id);
              const catMeta = getCategoryMeta(item.category);
              const hasFavNote = Boolean(window.FavoriteNoteAPI?.isAvailable && typeof window.FavoriteNoteAPI.saveTurnSideItem === "function");
              const savedInFav = hasFavNote && Boolean(window.FavoriteNoteAPI.hasTurnSideItem?.(item.id));
              return `
                <div class="sd-archive-card ${queued ? "is-queued" : ""}" data-arch-id="${escapeHtml(item.id)}">
                  <div class="sd-archive-card-head">
                    ${renderPixelSvg(item.icon)}
                    <div class="sd-archive-card-title">${escapeHtml(item.title)} <span style="opacity:0.65;font-weight:400;font-size:11px;">(${catMeta.short})</span></div>
                    <span class="sd-archive-card-time">${formatTimeShort(item.timestamp)}</span>
                  </div>
                  <div class="sd-archive-card-body">${formatCardText(item.content)}</div>
                  <div class="sd-archive-card-actions">
                    <button type="button" class="menu_button sd-arch-queue">${queued ? "✅ 예약 취소" : "📌 다음 턴 넣기"}</button>
                    ${
                      hasFavNote
                        ? `<button type="button" class="menu_button sd-arch-fav">${savedInFav ? "💌 보관됨" : "💌 정실노트"}</button>`
                        : ""
                    }
                    <button type="button" class="menu_button sd-arch-del" title="삭제">🗑️</button>
                  </div>
                </div>
              `;
            })
            .join("");

    wrap.innerHTML = `
      <div class="sd-archive-top">
        <div style="font-weight:700;font-size:14px;">🫧 턴사이 아카이브 (${archive.length}) · 다음 턴 예약 ${qCount}개</div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="menu_button" id="sd_arch_drop_now">🎲 지금 띄우기</button>
          <button type="button" class="menu_button" id="sd_arch_clear_all">🧹 비우기</button>
        </div>
      </div>
      <div class="sd-archive-list">${cardsHtml}</div>
    `;

    wrap.querySelector("#sd_arch_drop_now")?.addEventListener("click", () => {
      triggerSceneDrop({ manual: true });
    });

    wrap.querySelector("#sd_arch_clear_all")?.addEventListener("click", () => {
      const s = getSettings();
      s.archivesByChat[getCurrentChatKey()] = [];
      saveSettingsDebounced();
      renderList();
    });

    wrap.querySelectorAll(".sd-archive-card").forEach((card) => {
      const id = card.getAttribute("data-arch-id");
      card.querySelector(".sd-arch-queue")?.addEventListener("click", () => {
        const found = getChatArchive().find((a) => a.id === id);
        if (found) {
          toggleQueueItem(found);
          renderList();
        }
      });
      card.querySelector(".sd-arch-fav")?.addEventListener("click", () => {
        const found = getChatArchive().find((a) => a.id === id);
        if (!found || !window.FavoriteNoteAPI?.saveTurnSideItem) return;
        const already = Boolean(window.FavoriteNoteAPI.hasTurnSideItem?.(found.id));
        if (already) {
          window.FavoriteNoteAPI.removeTurnSideItem?.(found.id);
          playSfx("close");
          toastr?.info?.("정실노트 보관을 해제했습니다.", "🫧 턴사이 × 💌 정실노트");
        } else {
          const res = window.FavoriteNoteAPI.saveTurnSideItem(found);
          if (res?.ok) {
            playSfx("pin");
            toastr?.success?.("💌 정실노트에 영구 보관했습니다!", "🫧 턴사이 × 💌 정실노트");
          }
        }
        renderList();
      });
      card.querySelector(".sd-arch-del")?.addEventListener("click", () => {
        const s = getSettings();
        const key = getCurrentChatKey();
        s.archivesByChat[key] = (s.archivesByChat[key] || []).filter((a) => a.id !== id);
        saveSettingsDebounced();
        renderList();
      });
    });
  }

  renderList();
  await callGenericPopup(wrap, POPUP_TYPE.TEXT, "", { wide: true, okButton: "닫기" });
}

/* =========================================================
   요술봉 메뉴 & 설정 UI 바인딩
   ========================================================= */
function syncWandMenuButton() {
  const s = getSettings();
  const existing = document.getElementById("sd_wand_menu_item");
  if (!s.showInWandMenu) {
    existing?.remove();
    return;
  }
  if (existing) return;

  const menu = document.getElementById("extensionsMenu");
  if (!menu) return;

  const item = document.createElement("div");
  item.id = "sd_wand_menu_item";
  item.className = "list-group-item flex-container flexGap5 interactable";
  item.tabIndex = 0;
  item.innerHTML = `<span style="display:inline-flex;align-items:center;justify-content:center;width:1.25em;font-size:1.05em;line-height:1;">🫧</span><span>턴사이 아카이브</span>`;
  item.addEventListener("click", () => {
    jQuery("#extensionsMenu").hide();
    openArchiveModal();
  });
  menu.appendChild(item);
}

function populateProfileDropdown() {
  const selectEl = document.getElementById("sd_profile");
  if (!selectEl) return;

  const s = getSettings();
  const profiles = extension_settings?.connectionManager?.profiles || [];
  selectEl.innerHTML = '<option value="">-- 연결 프로필 선택 --</option>';

  for (const p of profiles) {
    if (!p?.id) continue;
    const opt = document.createElement("option");
    opt.value = p.id;
    opt.textContent = p.name || p.id;
    if (p.id === s.profileId) opt.selected = true;
    selectEl.appendChild(opt);
  }
}

async function testConnection() {
  const statusEl = document.getElementById("sd_status");
  if (statusEl) statusEl.textContent = "연결 테스트 중...";
  const start = performance.now();
  try {
    const out = await callProfileStream({
      systemPrompt: "Reply with OK and one Korean word.",
      userPrompt: "Test",
      maxTokens: 120,
      temperature: 0.2,
    });
    const sec = ((performance.now() - start) / 1000).toFixed(2);
    if (statusEl) {
      statusEl.textContent = out ? `성공 (${sec}초): ${out}` : `응답이 비어 있음 (${sec}초)`;
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = `실패: ${err.message}`;
  }
}

async function selfUpdateExtension() {
  const statusEl = document.getElementById("sd_status");
  if (statusEl) statusEl.textContent = "⏳ 업데이트 확인 중...";
  const headers = getRequestHeaders();
  const tryReq = async (global) => {
    const res = await fetch("/api/extensions/update", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ extensionName: "st-turnside", global }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  };

  try {
    let data;
    try {
      data = await tryReq(false);
    } catch {
      data = await tryReq(true);
    }
    const msg = data?.isUpToDate
      ? "✅ 이미 최신 버전입니다!"
      : "✅ 업데이트 완료! 새로고침(F5) 하시면 바로 적용됩니다.";
    if (statusEl) statusEl.textContent = msg;
    toastr?.success?.(msg, "🫧 턴사이");
  } catch (err) {
    const msg = `업데이트 실패: ${err?.message || "오류"}`;
    if (statusEl) statusEl.textContent = msg;
    toastr?.error?.(msg, "🫧 턴사이");
  }
}

async function loadSettingsUI() {
  const htmlUrl = new URL("./settings.html", import.meta.url).href;
  const html = await fetch(htmlUrl).then((r) => r.text());
  jQuery("#extensions_settings2").append(html);

  const s = getSettings();

  const bindCheck = (id, key, onChange) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.checked = Boolean(s[key]);
    el.addEventListener("change", () => {
      updateSetting(key, el.checked);
      if (onChange) onChange(el.checked);
    });
  };

  bindCheck("sd_enabled", "enabled", (val) => {
    syncQueuedPrompt();
    if (!val) hideDock();
    else renderDock();
  });
  bindCheck("sd_auto_drop", "autoDropOnGenerate");
  bindCheck("sd_include_persona", "includePersonaTmi");
  bindCheck("sd_show_labels", "showLabels", () => renderDock());
  bindCheck("sd_sfx", "sfxEnabled");
  bindCheck("sd_wand_menu", "showInWandMenu", () => syncWandMenuButton());

  populateProfileDropdown();
  document.getElementById("sd_profile")?.addEventListener("change", (e) => {
    updateSetting("profileId", e.target.value);
  });
  document.getElementById("sd_refresh_profiles")?.addEventListener("click", () => {
    populateProfileDropdown();
    const st = document.getElementById("sd_status");
    if (st) st.textContent = "프로필 목록을 새로고침했습니다.";
  });

  const dropCountEl = document.getElementById("sd_drop_count");
  if (dropCountEl) {
    dropCountEl.value = String(s.dropCount || 3);
    dropCountEl.addEventListener("change", () => updateSetting("dropCount", Number(dropCountEl.value)));
  }

  const langEl = document.getElementById("sd_output_lang");
  if (langEl) {
    langEl.value = s.outputLang || "ko";
    langEl.addEventListener("change", () => updateSetting("outputLang", langEl.value));
  }

  document.getElementById("sd_test_drop")?.addEventListener("click", () => {
    triggerSceneDrop({ manual: true });
  });
  document.getElementById("sd_open_archive")?.addEventListener("click", () => {
    openArchiveModal();
  });
  document.getElementById("sd_test_conn")?.addEventListener("click", () => {
    testConnection();
  });
  document.getElementById("sd_update_ext")?.addEventListener("click", () => {
    selfUpdateExtension();
  });
  document.getElementById("sd_clear_queue")?.addEventListener("click", () => {
    queuedItems = [];
    activeConsumedIds.clear();
    syncQueuedPrompt();
    renderDock();
    const st = document.getElementById("sd_status");
    if (st) st.textContent = "다음 턴 예약 목록을 비웠습니다.";
  });

  syncWandMenuButton();
}

/* =========================================================
   초기화 및 실리태번 이벤트 연결
   ========================================================= */
jQuery(async () => {
  await loadSettingsUI();
  ensureDockElement();

  let pendingUserSend = false;

  if (event_types.MESSAGE_SENT) {
    eventSource.on(event_types.MESSAGE_SENT, () => {
      pendingUserSend = true;
    });
  }

  eventSource.on(event_types.GENERATION_STARTED, (type, _opts, dryRun) => {
    if (dryRun) return;
    if (type === "quiet" || type === "impersonate") return;
    const isUserSend = pendingUserSend;
    pendingUserSend = false;

    const s = getSettings();
    if (!s.enabled) return;

    // 예약된 떡밥이 있으면 이번 턴 소비 대상으로 확정 + 알림
    const countToInject = queuedItems.length;
    if (countToInject > 0) {
      markQueuedAsConsuming();
      toastr?.info?.(`📌 채택한 떡밥 ${countToInject}개를 이번 턴에 반영합니다.`, "🫧 턴사이");
    }

    if (s.autoDropOnGenerate && isUserSend) {
      triggerSceneDrop({ manual: false });
    }
  });

  eventSource.on(event_types.GENERATION_ENDED, () => {
    finalizeConsumedQueue();
  });

  if (event_types.GENERATION_STOPPED) {
    eventSource.on(event_types.GENERATION_STOPPED, () => {
      pendingUserSend = false;
      // 생성 중단/에러 시 예약 항목이 증발하지 않도록 소비 표시만 되돌림
      activeConsumedIds.clear();
      syncQueuedPrompt();
    });
  }

  if (event_types.CHAT_CHANGED) {
    eventSource.on(event_types.CHAT_CHANGED, () => {
      pendingUserSend = false;
      if (activeDropController) activeDropController.abort();
      currentDrops = [];
      isStreamingDrops = false;
      queuedItems = [];
      activeConsumedIds.clear();
      recentAngles = [];
      recentTitles = [];
      applyExtensionPromptDepth0("");
      closeDropCard();
      hideDock();
      populateProfileDropdown();
      syncWandMenuButton();
    });
  }
});

/* =========================================================
   💌 정실노트 연동 브릿지 (선택적 연동)
   ========================================================= */
window.TurnSideAPI = globalThis.TurnSideAPI = {
  isAvailable: true,
  isQueued(itemId) {
    return isItemQueued(itemId);
  },
  toggleQueue(item) {
    if (!item?.content) return false;
    return toggleQueueItem(item);
  },
};
