/* =====================================================================
   Paper 3 — interactive revision tool
   - All Paper 3 questions declared as data
   - Local marking for short/structured answers
   - AI marking for explain/describe/extended-response
   - Progress saved to localStorage
   ===================================================================== */

(() => {

  // ------------------- HELPERS -------------------

  const $ = (sel, root = document) => root.querySelector(sel);
  const el = (tag, attrs = {}, ...children) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") e.className = v;
      else if (k === "html") e.innerHTML = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c == null) continue;
      e.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return e;
  };
  const norm = (s) => (s || "").toString().trim().toLowerCase().replace(/\s+/g, " ");

  // ------------------- IMAGES -------------------

  const svgInlineUri = (id) => {
    const svg = document.getElementById(id).textContent.trim();
    return "data:image/svg+xml;utf8," + encodeURIComponent(svg);
  };

  // ------------------- LOCAL MARKERS -------------------
  // Each marker takes the student's answer string and returns
  //   { mark, outOf, status: "correct"|"partial"|"incorrect", summary, strengths, improvements, modelAnswer }

  const markers = {

    // Multiple-choice / single radio
    radio: (answer, { correct, marks, explain }) => {
      const ok = answer === correct;
      return {
        mark: ok ? marks : 0,
        outOf: marks,
        status: ok ? "correct" : "incorrect",
        summary: ok ? "Correct." : `Not quite — the correct answer is "${correct}".`,
        strengths: ok ? ["Right choice."] : [],
        improvements: ok ? [] : [explain || "Review the relevant section of your notes."],
      };
    },

    // Short answer: keyword check
    keywords: (answer, { groups, marks, modelAnswer, explain }) => {
      // groups is an array of arrays — each inner array is a list of acceptable
      // synonyms; the student must hit ONE keyword from each group to score
      // the corresponding mark.
      const a = norm(answer);
      let hit = 0;
      const matched = [];
      const missed = [];
      for (const g of groups) {
        const matchedKw = g.find(kw => a.includes(norm(kw)));
        if (matchedKw) { hit++; matched.push(matchedKw); }
        else missed.push(g[0]);
      }
      const cap = Math.min(hit, marks);
      let status = "incorrect";
      if (cap >= marks) status = "correct";
      else if (cap > 0) status = "partial";
      return {
        mark: cap,
        outOf: marks,
        status,
        summary: status === "correct"
          ? "Looks good — you covered the key points."
          : status === "partial"
            ? `Partial credit. You hit ${cap} of ${marks} key ideas.`
            : "Doesn't appear to cover the key ideas. See the model answer.",
        strengths: matched.length ? matched.map(m => `Mentioned "${m}"`) : [],
        improvements: missed.length
          ? missed.map(m => `Try to mention something about "${m}"`)
          : [],
        modelAnswer: status === "correct" ? null : modelAnswer,
      };
    },

    // Exact short text (case-insensitive, whitespace-tolerant)
    exact: (answer, { acceptable, marks, modelAnswer, hint }) => {
      const a = norm(answer);
      const ok = acceptable.some(opt => norm(opt) === a);
      return {
        mark: ok ? marks : 0,
        outOf: marks,
        status: ok ? "correct" : "incorrect",
        summary: ok ? "Correct." : `Not what we were looking for. Acceptable answers: ${acceptable.join(" / ")}.`,
        strengths: ok ? ["Correct value."] : [],
        improvements: ok ? [] : [hint || "Recheck your working."],
        modelAnswer: ok ? null : modelAnswer,
      };
    },

    // Multi-cell matrix — array of expected values (in order); flexible cell-level
    // checking (each cell is independent)
    matrix: (cells, { expected, marks, modelAnswer }) => {
      let hit = 0;
      const wrong = [];
      for (let i = 0; i < expected.length; i++) {
        const got = norm(cells[i] || "");
        const exp = expected[i];
        const okForThis = Array.isArray(exp)
          ? exp.some(opt => norm(opt) === got)
          : norm(exp) === got;
        if (okForThis) hit++;
        else wrong.push(i);
      }
      const total = expected.length;
      const earned = Math.round((hit / total) * marks);
      let status = "incorrect";
      if (hit === total) status = "correct";
      else if (hit > 0) status = "partial";
      return {
        mark: earned,
        outOf: marks,
        status,
        summary: hit === total
          ? "All cells correct."
          : `${hit} of ${total} cells correct.`,
        strengths: hit > 0 ? [`Got ${hit} cell${hit === 1 ? "" : "s"} right.`] : [],
        improvements: wrong.length ? [`${wrong.length} cell${wrong.length === 1 ? " is" : "s are"} incorrect — review the model answer.`] : [],
        modelAnswer: hit === total ? null : modelAnswer,
      };
    },
  };

  // ------------------- AI FEEDBACK -------------------

  async function aiMark(part) {
    const ans = collectAnswer(part);
    if (!ans || ans.trim().length < 5) {
      return {
        mark: 0,
        outOf: part.marks,
        status: "incorrect",
        summary: "Your answer is too short to mark — write a sentence or two addressing the question.",
        strengths: [],
        improvements: ["Try writing a fuller response that engages with the question."],
      };
    }
    const resp = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        questionId: part.id,
        questionText: part.text,
        studentAnswer: ans,
        markScheme: part.markScheme,
        totalMarks: part.marks,
      }),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || `Server returned ${resp.status}.`);
    }
    const j = await resp.json();
    // Decide a status from the mark proportion
    const ratio = part.marks ? j.mark / part.marks : 0;
    const status = ratio >= 0.8 ? "correct" : ratio >= 0.4 ? "partial" : "incorrect";
    return { ...j, status };
  }

  // ------------------- ANSWER COLLECTORS -------------------

  function collectAnswer(part) {
    const root = document.getElementById(`part-${part.id}`);
    if (!root) return "";
    if (part.input === "radio") {
      const sel = root.querySelector("input[type=radio]:checked");
      return sel ? sel.value : "";
    }
    if (part.input === "matrix") {
      return [...root.querySelectorAll("input.matrix-cell")].map(i => i.value);
    }
    const ta = root.querySelector("textarea, input[type=text]");
    return ta ? ta.value : "";
  }

  // ------------------- QUESTIONS DATA -------------------
  // Each question -> { num, topic, totalMarks, intro?, parts: [...] }
  // Each part has either { type:"local", marker, options } OR { type:"ai", markScheme }
  // input: "text" | "code" | "radio" | "matrix" (default text)

  const QUESTIONS = [

    // ============ Q1 — Processor (CPU↔RAM bus diagram) ============
    {
      num: 1,
      topic: "1.1.1 Structure and function of the processor",
      totalMarks: 7,
      intro: "The diagram below shows the buses connecting the CPU to main memory.",
      code: [
        "         +-------+              +---------+",
        "         |       |  ===========>|         |",
        "         |       |  Bus X       |         |",
        "         |  CPU  |  <==========>|   RAM   |",
        "         |       |  Bus Y       |         |",
        "         |       |  ----------->|         |",
        "         +-------+  Bus Z       +---------+",
      ],
      parts: [
        {
          id: "1a",
          label: "(a)",
          text: "State the name of EACH of the buses labelled X, Y and Z, and describe the data that travels along each.",
          marks: 6,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 6 marks: 1 for naming each bus correctly (3 marks total) and 1 for a correct description of the data each carries (3 marks total). Expected: Bus X = ADDRESS bus, carries the memory address the CPU wants to read from / write to (unidirectional CPU → RAM). Bus Y = DATA bus, carries the data or instruction being transferred (bidirectional). Bus Z = CONTROL bus, carries control signals (read, write, clock, interrupt) coordinating the operation. Accept any allocation of names to X/Y/Z provided the description matches the bus name. If a student names 'address' but describes it as bidirectional, only the name mark is awarded for that bus.",
        },
        {
          id: "1b",
          label: "(b)",
          text: "State ONE difference between Von Neumann and Harvard architectures.",
          marks: 1,
          input: "text",
          type: "ai",
          markScheme:
            "Award 1 mark for any clearly contrasted difference. Canonical: Von Neumann uses ONE memory and ONE bus for both data and instructions; Harvard uses SEPARATE memories and buses for data and instructions. Accept other valid differences (security, parallelism, cost).",
        },
      ],
    },

    // ============ Q2 — Pipelining + multicore ============
    {
      num: 2,
      topic: "1.1.2 Types of processor",
      totalMarks: 6,
      parts: [
        {
          id: "2a",
          label: "(a)",
          text: "Describe the principle of pipelining and explain why it works less effectively on a CISC processor than on a RISC processor.",
          marks: 4,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. Up to 2 for explaining pipelining: (1) splits the FDE cycle into separate stages so DIFFERENT instructions can be in different stages at the same time. (2) increases throughput — more instructions complete per unit time. Up to 2 for the RISC vs CISC contrast: (3) RISC instructions are uniform / take similar cycles each, so each pipeline stage takes a predictable time and the pipeline stays full. (4) CISC instructions vary in length and number of cycles needed — slow/complex instructions cause pipeline stalls or bubbles, reducing the speed-up.",
        },
        {
          id: "2b",
          label: "(b)",
          text: "State TWO benefits of using a multicore CPU when running modern desktop software.",
          marks: 2,
          input: "text",
          type: "ai",
          markScheme:
            "Award 1 mark per valid distinct benefit, max 2. Valid: (i) multiple programs can run truly in parallel — browser, video, IDE simultaneously without slowing each other; (ii) a multi-threaded single program can split work across cores and finish faster (e.g. video editing, image processing); (iii) better responsiveness — one core handles UI while others run background tasks (compilation, sync). Naming alone is enough; brief justification expected at A-Level.",
        },
      ],
    },

    // ============ Q3 — I/O and storage ============
    {
      num: 3,
      topic: "1.1.3 Input, output and storage",
      totalMarks: 6,
      parts: [
        {
          id: "3a",
          label: "(a)",
          text: "Compare the characteristics of magnetic and flash storage. Your answer should refer to capacity, durability, speed and cost.",
          marks: 4,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award 1 mark per correctly contrasted attribute, with both sides present. (1) Capacity: magnetic offers larger maximum capacity per unit at the same price; flash is catching up but cost per GB remains higher. (2) Durability: flash has no moving parts, resists shocks/drops; magnetic has spinning platters / read-write head that can be damaged. (3) Speed: flash is significantly faster for random and sequential access; magnetic has slower seek time due to head movement. (4) Cost: magnetic is much cheaper per GB at high capacities; flash is more expensive per GB. Both sides of each comparison must be present to score that attribute's mark.",
        },
        {
          id: "3b",
          label: "(b)",
          text: "Explain ONE situation in which a computer system would benefit from having more RAM rather than a faster CPU.",
          marks: 2,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 2 marks. (1) Valid scenario — running many large applications simultaneously, working with large datasets (video editing, photo editing, VMs, large IDEs, database server). (2) Explanation — when RAM is full, OS pages data to slower disk-based virtual memory, causing severe slowdowns. More RAM avoids this and a faster CPU cannot compensate for disk I/O wait time.",
        },
      ],
    },

    // ============ Q4 — Systems software (kernel + Round Robin) ============
    {
      num: 4,
      topic: "1.2.1 Systems software",
      totalMarks: 7,
      parts: [
        {
          id: "4a",
          label: "(a)",
          text: "Describe the role of the kernel in a modern operating system.",
          marks: 3,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 3 marks. (1) Kernel is the core of the OS — runs in privileged mode with full hardware access. (2) Manages key resources: memory (allocation/paging), CPU time (scheduling), devices (drivers / I/O). (3) Mediates access between applications and hardware via system calls — applications don't touch hardware directly.",
        },
        {
          id: "4b",
          label: "(b)",
          text: "Many operating systems use a Round Robin scheduler. Explain how Round Robin scheduling works AND describe how the choice of time slice (quantum) affects performance.",
          marks: 4,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. (1) Each ready process gets a fixed time slice (quantum); when expired, it goes to the back of the ready queue and the next process runs. (2) Mechanism cycles through processes — fair, prevents starvation, gives each regular short bursts of CPU. (3) Quantum too LARGE — behaves like FCFS, long processes hog the CPU, hurts interactive responsiveness. (4) Quantum too SMALL — high context-switching overhead, OS time wasted saving/restoring state, throughput drops.",
        },
      ],
    },

    // ============ Q5 — LMC: multiply by repeated addition ============
    {
      num: 5,
      topic: "1.2.4 Types of programming language",
      totalMarks: 12,
      lmc: true,
      intro:
        "The LMC program below is intended to multiply two non-negative integers, A and B, by repeated addition. The user enters A first, then B.",
      code: [
        "        INP",
        "        STA  A",
        "        INP",
        "        STA  B",
        "        LDA  ZERO",
        "        STA  RES",
        "LOOP    LDA  B",
        "        BRZ  DONE",
        "        LDA  RES",
        "        ADD  A",
        "        STA  RES",
        "        LDA  B",
        "        SUB  ONE",
        "        STA  B",
        "        BRA  LOOP",
        "DONE    LDA  RES",
        "        OUT",
        "        HLT",
        "A       DAT",
        "B       DAT",
        "RES     DAT",
        "ZERO    DAT  0",
        "ONE     DAT  1",
      ],
      parts: [
        {
          id: "5a",
          label: "(a)",
          text: "State the value that the program will output when the user enters A = 6 and B = 4. Show your working with a trace table.",
          marks: 4,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. Expected output: 24. (1) Correct final output 24. (2) Trace table or step-by-step working showing RES building up (any clear evidence). (3) Correctly identifies B decreasing each iteration and the loop terminating when B reaches 0. (4) All four iterations correctly traced. Bare '24' with no working = 1/4. Trace with one slip but correct method = 3/4.",
        },
        {
          id: "5b",
          label: "(b)",
          text: "Explain why this program would NOT terminate (it would loop forever) if the user entered B = -1 instead of a non-negative number. Refer to a specific instruction in your answer.",
          marks: 3,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 3 marks. (1) The loop test is BRZ DONE — it only branches to DONE when B is exactly ZERO. (2) If B starts at -1, SUB ONE makes B = -2, then -3, etc. — B never becomes 0, so BRZ never triggers. (3) Program loops forever, growing RES indefinitely (or until LMC's word size wraps round). Must reference the BRZ instruction to score 3.",
        },
        {
          id: "5c",
          label: "(c)",
          text: "Write a complete LMC program that reads ONE number from the user and outputs DOUBLE that number (i.e. multiplies by 2 using addition rather than multiplication).",
          marks: 4,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. One valid solution:\n        INP\n        STA  N\n        LDA  N\n        ADD  N\n        OUT\n        HLT\nN       DAT\n\n(1) INP and STA to a labelled location. (2) LDA the stored value into the accumulator. (3) ADD the same value (the doubling step). (4) OUT and HLT, with a correctly declared DAT for storage. Accept variants such as a loop adding N twice. Award all 4 marks for any working program.",
        },
        {
          id: "5d",
          label: "(d)",
          text: "State ONE benefit of writing a program in a high-level language rather than in assembly language such as LMC.",
          marks: 1,
          input: "text",
          type: "ai",
          markScheme:
            "Award 1 mark for any one of: easier to write/read/maintain; more concise (one statement = many machine instructions); portable across architectures; built-in data structures and libraries; supports abstraction.",
        },
      ],
    },

    // ============ Q6 — Databases (cinema schema, JOINs no aggregates) ============
    {
      num: 6,
      topic: "1.3.2 Databases",
      totalMarks: 10,
      intro:
        "A cinema chain database has three tables:\n\nFilm (FilmID PK, Title, Director, RuntimeMins, Rating)\nScreening (ScreeningID PK, FilmID FK, ScreenNo, StartTime, Date)\nBooking (BookingID PK, ScreeningID FK, CustomerEmail, Seats, BookingDate)",
      parts: [
        {
          id: "6a",
          label: "(a)",
          text: "Describe what is meant by a one-to-many relationship and identify ONE such relationship in the schema above.",
          marks: 3,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 3 marks. (1) ONE record in the first table can be linked to MANY records in the second table; each record in the second table relates back to only ONE record in the first. (2) Implemented in a relational database by placing the primary key of the 'one' side as a foreign key on the 'many' side. (3) Example from schema: ONE Film has MANY Screenings (FilmID is PK in Film, FK in Screening); OR ONE Screening has MANY Bookings.",
        },
        {
          id: "6b",
          label: "(b)",
          text: "Write an SQL statement that uses a JOIN to return the Title of every film that has a screening on the date '2026-06-15'. The result must not contain duplicate film titles.",
          marks: 4,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. Expected:\nSELECT DISTINCT Film.Title\nFROM   Film\nJOIN   Screening ON Film.FilmID = Screening.FilmID\nWHERE  Screening.Date = '2026-06-15';\n\n(1) SELECT Title (with table qualifier or context-clear). (2) Correct JOIN of Film and Screening on FilmID. (3) WHERE clause on Screening.Date = '2026-06-15' (date in single quotes). (4) DISTINCT used to avoid duplicate film titles. Accept WHERE-clause join syntax. Accept INNER JOIN. Without DISTINCT but otherwise correct = 3/4.",
        },
        {
          id: "6c",
          label: "(c)",
          text: "Write an SQL statement that uses a JOIN to return the CustomerEmail, the film Title and the StartTime of every booking made for screenings in Screen 3. Order the results by StartTime (earliest first).",
          marks: 3,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 3 marks. Expected:\nSELECT Booking.CustomerEmail, Film.Title, Screening.StartTime\nFROM   Booking\nJOIN   Screening ON Booking.ScreeningID = Screening.ScreeningID\nJOIN   Film      ON Screening.FilmID    = Film.FilmID\nWHERE  Screening.ScreenNo = 3\nORDER BY Screening.StartTime ASC;\n\n(1) Two JOINs across all three tables (Booking → Screening → Film) with correct ON conditions. (2) WHERE Screening.ScreenNo = 3 (numeric, no quotes). (3) Correct ORDER BY StartTime (ASC may be omitted as default). Accept WHERE-clause join syntax. Selecting all three required columns is implicit — deduct 1 if a column is missing.",
        },
      ],
    },

    // ============ Q7 — Networks (packet switching + TCP/IP layers) ============
    {
      num: 7,
      topic: "1.3.3 Networks",
      totalMarks: 7,
      parts: [
        {
          id: "7a",
          label: "(a)",
          text: "Explain how data is transmitted across a network using packet switching.",
          marks: 3,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 3 marks. (1) Data is broken down into small units called packets, each labelled with source and destination addresses and a sequence number. (2) Packets travel independently across the network — each may take a different route based on current network conditions. (3) At the destination, packets are reassembled into the original message using their sequence numbers; missing/corrupt packets can be re-requested.",
        },
        // Q7b — four TCP/IP layer matchings, one mark each. Local radios.
        {
          id: "7b1",
          label: "(b) i",
          text: "HTTP — used by a browser to request a web page.",
          marks: 1,
          input: "radio",
          type: "local",
          marker: "radio",
          options: {
            choices: ["Application", "Transport", "Internet", "Link"],
            correct: "Application",
            marks: 1,
            explain: "HTTP sits at the Application layer — it is the protocol that browsers and servers use to exchange web data."
          },
        },
        {
          id: "7b2",
          label: "(b) ii",
          text: "Splitting outgoing data into packets and reassembling incoming packets in order.",
          marks: 1,
          input: "radio",
          type: "local",
          marker: "radio",
          options: {
            choices: ["Application", "Transport", "Internet", "Link"],
            correct: "Transport",
            marks: 1,
            explain: "Segmentation/reassembly and reliable delivery are Transport-layer functions (TCP / UDP)."
          },
        },
        {
          id: "7b3",
          label: "(b) iii",
          text: "Routing packets between networks using IP addresses.",
          marks: 1,
          input: "radio",
          type: "local",
          marker: "radio",
          options: {
            choices: ["Application", "Transport", "Internet", "Link"],
            correct: "Internet",
            marks: 1,
            explain: "IP routing is the defining function of the Internet (Network) layer."
          },
        },
        {
          id: "7b4",
          label: "(b) iv",
          text: "Sending bits across the physical wire / wireless medium between two adjacent devices.",
          marks: 1,
          input: "radio",
          type: "local",
          marker: "radio",
          options: {
            choices: ["Application", "Transport", "Internet", "Link"],
            correct: "Link",
            marks: 1,
            explain: "Physical transmission of bits between adjacent devices is the Link (Network Access / Data Link) layer."
          },
        },
      ],
    },

    // ============ Q8 — Web technologies — message-board JS ============
    {
      num: 8,
      topic: "1.3.4 Web technologies — code",
      totalMarks: 9,
      intro: "A community website lets users post short messages. The HTML and JavaScript below add a new message to a list when the user clicks the \"Post\" button.",
      code: [
        '<!DOCTYPE html>',
        '<html>',
        '<head>',
        '    <title>Message Board</title>',
        '    <style>',
        '        ul#messages { list-style: none; padding: 0; }',
        '        li.msg { padding: 6px; border-bottom: 1px solid #ccc; }',
        '        .error { color: red; font-weight: bold; }',
        '    </style>',
        '</head>',
        '<body>',
        '    <h1>Messages</h1>',
        '    <ul id="messages"></ul>',
        '    <input type="text" id="msgInput" maxlength="140">',
        '    <button onclick="addMessage()">Post</button>',
        '    <p id="status"></p>',
        '',
        '    <script>',
        '        function addMessage() {',
        '            var input = document.getElementById(\'msgInput\');',
        '            var text  = input.value;',
        '            var list  = document.getElementById(\'messages\');',
        '            var item  = document.createElement(\'li\');',
        '            item.textContent = text;',
        '            item.className   = \'msg\';',
        '            list.appendChild(item);',
        '            input.value = \'\';',
        '        }',
        '    </script>',
        '</body>',
        '</html>',
      ],
      parts: [
        {
          id: "8a",
          label: "(a)",
          text: "Describe what happens, in order, when a user types \"Hello!\" into the input box and clicks the Post button.",
          marks: 3,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 3 marks, 1 per distinct stage. (1) User types into the input — input element's value becomes \"Hello!\". (2) Clicking Post triggers the onclick handler, which calls addMessage(); function reads input value, creates a new <li>, sets textContent to \"Hello!\" and applies the class \"msg\". (3) New <li> is appended as a child of <ul id=\"messages\">; the input is cleared (input.value = '').",
        },
        {
          id: "8b",
          label: "(b)",
          text: "State the CSS selector that targets every <li> element with class=\"msg\" inside the <ul id=\"messages\">.",
          marks: 1,
          input: "text",
          type: "ai",
          markScheme:
            "Award 1 mark for a selector that scopes 'li.msg' within 'ul#messages'. Accept: ul#messages li.msg, #messages li.msg, #messages .msg. Bare '.msg' or 'li.msg' without parent context does NOT score (the question specified 'inside the ul').",
        },
        {
          id: "8c",
          label: "(c)",
          text: "Modify the addMessage() function so that:\n• if the input box is empty (or contains only spaces), the function does NOT add a message and instead displays the text 'Message cannot be empty' in the <p id=\"status\"> element with the class 'error';\n• if a message is successfully posted, the status <p> is cleared (its textContent set to empty).\n\nWrite the modified function in JavaScript OR pseudocode.",
          marks: 5,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 5 marks. (1) Correct emptiness check that handles whitespace-only — e.g. via input.value.trim() === ''. (2) Status element textContent set to 'Message cannot be empty'. (3) Class 'error' applied to the status element (className, classList.add, or setAttribute). (4) Function returns/exits early without appending the message when invalid. (5) On successful post, status textContent cleared (set to empty string). Pseudocode equivalents fully accepted. If only checking for empty string and not whitespace, award 4/5. If validation is checked but the function still appends the message, award up to 3/5.",
        },
      ],
    },

    // ============ Q9 — Data types ============
    {
      num: 9,
      topic: "1.4.1 Data types",
      totalMarks: 8,
      parts: [
        {
          id: "9a-i",
          label: "(a) i",
          text: "Convert 01100100 (8-bit two's complement) to denary. Show your working.",
          marks: 2,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 2 marks. Expected: 100. (1) MSB is 0 → positive. 64 + 32 + 4 = 100. (2) Working shown (place-value table or direct addition). Bare '100' with no working = 1/2.",
        },
        {
          id: "9a-ii",
          label: "(a) ii",
          text: "Convert 11110001 (8-bit two's complement) to denary. Show your working.",
          marks: 2,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 2 marks. Expected: -15. (1) MSB is 1 → negative. Method A: invert (00001110), +1 (00001111 = 15), so original = -15. Method B: -128 + 64 + 32 + 16 + 1 = -15. (2) Working shown. Either method scores both marks if working is shown. Bare '-15' = 1/2.",
        },
        {
          id: "9b",
          label: "(b)",
          text: "Perform a logical LEFT shift of TWO places on the 8-bit binary number 00101101. State the result and the effect this has on the value when interpreted as an unsigned integer.",
          marks: 2,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 2 marks. (1) Result: 10110100. (2) Effect: multiplies the unsigned value by 2² = 4 (the original 00101101 = 45; the result 10110100 = 180 = 45 × 4).",
        },
        {
          id: "9c",
          label: "(c)",
          text: "State the maximum number of distinct values that can be represented using a 6-bit unsigned binary number.",
          marks: 1,
          input: "text",
          type: "ai",
          markScheme:
            "Award 1 mark for 64 (= 2⁶). Accept '2^6' or 'two to the six = 64'.",
        },
        {
          id: "9d",
          label: "(d)",
          text: "State ONE reason why the UNICODE character set was developed despite ASCII already being widely used.",
          marks: 1,
          input: "text",
          type: "ai",
          markScheme:
            "Award 1 mark for any clear statement that ASCII can only represent 128/256 characters — cannot encode characters from non-Latin scripts (Chinese, Arabic, Devanagari, etc.), emoji, or many mathematical symbols. UNICODE supports over a million characters covering virtually all written languages.",
        },
      ],
    },

    // ============ Q10 — Data structures: queue + 2D array ============
    {
      num: 10,
      topic: "1.4.2 Data structures — code",
      totalMarks: 10,
      intro: "A queue is being implemented as a class using an internal list called items. The class definition is shown below.",
      code: [
        "class Queue",
        "    private items   // an empty list",
        "",
        "    public procedure enqueue(value)",
        "        // Part (a) — write this procedure",
        "    endprocedure",
        "",
        "    public function dequeue()",
        "        // Part (b) — write this function",
        "    endfunction",
        "",
        "    public function isEmpty()",
        "        return length(items) == 0",
        "    endfunction",
        "endclass",
      ],
      parts: [
        {
          id: "10a",
          label: "(a)",
          text: "Write the body of the enqueue procedure. It should add the value to the BACK of the queue.",
          marks: 1,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award 1 mark for any correct way of adding the value to the end of items. Examples: items.append(value), items.push(value), items[length(items)] = value, items.add(value).",
        },
        {
          id: "10b",
          label: "(b)",
          text: "Write the body of the dequeue function. It should remove and return the value at the FRONT of the queue. If the queue is empty, the function should return -1.",
          marks: 3,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 3 marks. Expected:\npublic function dequeue()\n    if isEmpty() then\n        return -1\n    endif\n    value = items[0]\n    items.remove(0)         // or: items = items[1..]\n    return value\nendfunction\n\n(1) Empty check (calls isEmpty() OR length(items) == 0) and returns -1 when empty. (2) Retrieves the FRONT of the queue (items[0]) into a local variable. (3) Removes the front item AND returns the retrieved value. Accept items.popLeft() / items.shift() as a single-step front removal. Must include empty-case handling to score 3.",
        },
        {
          id: "10c",
          label: "(c)",
          text: "PART 2 — 2D arrays. A small image is stored as a 4×4 array of integers (brightness, 0=black, 255=white). The array contents are:\n\n[ 12, 250,  40, 200]\n[220, 100, 180,  30]\n[ 60, 240,  90, 130]\n[200,  10, 170,  80]\n\nWrite OCR pseudocode that goes through every pixel in this 4 × 4 array and counts how many pixels have a brightness GREATER THAN 128. The count should be stored in a variable called bright and printed at the end.",
          marks: 4,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. Expected:\nbright = 0\nfor row = 0 to 3\n    for col = 0 to 3\n        if image[row][col] > 128 then\n            bright = bright + 1\n        endif\n    next col\nnext row\nprint(bright)\n\n(1) Counter initialised to 0 before the loops. (2) Nested loops over both rows and columns (0..3 in each dimension). (3) Correct comparison (image[row][col] > 128) and increment. (4) Variable named 'bright' and printed at the end. Accept any correct equivalent — for-each, length() instead of literal 4, etc.",
        },
        {
          id: "10d",
          label: "(d)",
          text: "State ONE advantage of using a 2D array (rather than a 1D array of length 16) to store this image data.",
          marks: 2,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 2 marks. (1) Pixels can be accessed naturally by their (row, col) coordinates rather than calculating an offset (row × width + col). (2) Code clarity / fewer bugs — operations like 'sum a row' or 'check the neighbours of a pixel' map directly onto array indices.",
        },
      ],
    },

    // ============ Q11 — Boolean (alarm system + truth table) ============
    {
      num: 11,
      topic: "1.4.3 Boolean algebra",
      totalMarks: 7,
      intro:
        "A burglar alarm system has THREE inputs. The alarm output Q must be 1 (sound) when ANY of the following conditions are met:\n• the door sensor (D) is triggered AND the system is armed (A); OR\n• the window sensor (W) is triggered AND the system is armed (A).",
      parts: [
        {
          id: "11a-i",
          label: "(a) i",
          text: "Write a Boolean expression for Q in terms of A, D and W.",
          marks: 3,
          input: "text",
          type: "ai",
          markScheme:
            "Award up to 3 marks. Expected: Q = (A AND D) OR (A AND W). (1) All three variables A, D, W referenced correctly. (2) Correct logical combination (AND inside, OR outside). (3) Equation set as Q = ... Accept (D AND A) OR (W AND A) and dot/plus notation Q = A·D + A·W.",
        },
        {
          id: "11a-ii",
          label: "(a) ii",
          text: "Simplify the expression you wrote in (i) using a Boolean algebra rule. Name the rule you have used.",
          marks: 4,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. Expected: Q = A AND (D OR W) — factor out A. (1) Recognise A as the common factor. (2) Apply distribution to factor: Q = A AND (D OR W). (3) Final answer: Q = A · (D + W) OR equivalently Q = A AND (D OR W). (4) Rule named: distribution / distributive law (accept 'factoring').",
        },
        // Q11b — local matrix marker for truth table
        {
          id: "11b",
          label: "(b)",
          text: "Complete the truth table for the simplified expression Q = A AND (D OR W). Enter 0 or 1 in the Q column for each row.",
          marks: 3,
          input: "matrix",
          type: "local",
          marker: "matrix",
          matrix: {
            rows: ["000", "001", "010", "011", "100", "101", "110", "111"],
            cols: ["Q"],
            // Q = A AND (D OR W). With A=row[0], D=row[1], W=row[2]:
            // 000:0, 001:0, 010:0, 011:0, 100:0, 101:1, 110:1, 111:1
            expected: ["0", "0", "0", "0", "0", "1", "1", "1"],
            tableLabels: { row: "A D W", showABC: true },
          },
          options: {
            marks: 3,
            modelAnswer:
              "Q = A AND (D OR W). Q is 0 when A=0 (rows 1–4) and when A=1 with D=0 AND W=0 (row 5). Q = 1 for rows 6, 7, 8.",
          },
        },
      ],
    },

    // ============ Q12 — Programming techniques: recursive Fibonacci ============
    {
      num: 12,
      topic: "2.2.1 Programming techniques",
      totalMarks: 6,
      intro:
        "A programmer is asked to write a recursive function that calculates the Nth term of the Fibonacci sequence. The sequence is defined as:",
      code: [
        "fib(0) = 0",
        "fib(1) = 1",
        "fib(N) = fib(N - 1) + fib(N - 2)   for N >= 2",
      ],
      parts: [
        {
          id: "12a",
          label: "(a)",
          text: "Write a recursive function called fib(N) in OCR pseudocode that returns the Nth Fibonacci number.",
          marks: 4,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. Expected:\nfunction fib(N)\n    if N == 0 then\n        return 0\n    elseif N == 1 then\n        return 1\n    else\n        return fib(N - 1) + fib(N - 2)\n    endif\nendfunction\n\n(1) Function correctly declared with parameter N and includes return statements. (2) Base case for N = 0 returns 0. (3) Base case for N = 1 returns 1. (4) Recursive case correctly returns fib(N-1) + fib(N-2). Accept a single combined base case 'if N <= 1 then return N' for both base-case marks.",
        },
        {
          id: "12b",
          label: "(b)",
          text: "State ONE disadvantage of computing Fibonacci numbers using the recursive solution above.",
          marks: 2,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 2 marks. (1) Name the issue — repeated work / stack growth. (2) Explain the consequence. Valid: (a) repeated calculation: fib(5) calls fib(4) and fib(3); fib(4) calls fib(3) and fib(2); fib(3) is calculated multiple times — time grows exponentially. (b) Stack memory: each recursive call uses stack memory; for large N the program may run out of stack space (stack overflow).",
        },
      ],
    },

    // ============ Q13 — Trees (post-order + completing pseudocode) ============
    {
      num: 13,
      topic: "2.3.1 Algorithms — trees",
      totalMarks: 6,
      hasImage: "img-tree",
      intro: "The binary tree shown below stores integer values.",
      parts: [
        {
          id: "13a",
          label: "(a)",
          text: "Write down the order in which the nodes would be visited during a post-order (depth-first) traversal of this tree.",
          marks: 2,
          input: "text",
          type: "ai",
          markScheme:
            "Tree structure for marking: root = 60. Left subtree rooted at 35 with children 18 (left) and 44 (right); 18 has only a left child 12; 12 has only a right child 15. Right subtree of 60 is rooted at 82 which has only a right child 90. Post-order = left, right, root recursively. Expected answer: 15, 12, 18, 44, 35, 90, 82, 60. Award 2 marks for the fully correct sequence (any reasonable separator). Award 1 mark if one transposition or one missing/extra node, but the structure is otherwise correct (e.g. left half 15, 12, 18, 44, 35 correct OR right half 90, 82, 60 correct). Award 0 if the sequence is fundamentally wrong (e.g. pre-order or in-order).",
        },
        {
          id: "13b",
          label: "(b)",
          text: "The following pseudocode is intended to perform a post-order traversal of a binary tree, but THREE lines are missing. Complete the lines marked with \"..........\".\n\nprocedure postOrder(node)\n    if node is null then\n        return\n    endif\n    ............................   // (i) recurse left\n    ............................   // (ii) recurse right\n    ............................   // (iii) visit node\nendprocedure",
          marks: 4,
          input: "code", textTall: true,
          type: "ai",
          markScheme:
            "Award up to 4 marks. (1) (i) Recursive call on the left child: postOrder(node.left). (2) (ii) Recursive call on the right child: postOrder(node.right). (3) (iii) Visit (print/output) the current node's value AFTER both recursive calls — e.g. print(node.value) or output(node.data). (4) Correct ordering — left FIRST, then right, then visit (this is what makes it post-order). Accept output(node.data), visit(node), node.value etc. Order matters: pre-order (visit first) or in-order (visit between) only score 2/4 even if individual lines are correct.",
        },
      ],
    },

    // ============ Q14 — Sorting (extended response, AI levels-based) ============
    {
      num: 14,
      topic: "2.3.1 Algorithms — sorting (extended response)",
      totalMarks: 6,
      intro:
        "A leaderboard of player scores in an online game holds 50,000 entries. The leaderboard is updated every minute when a new game finishes — typically only ONE score changes between updates, but its position in the list could be anywhere. The list must remain sorted in DESCENDING order of score so the top players appear at the top.",
      parts: [
        {
          id: "14",
          label: "Q14",
          text:
            "Discuss the suitability of an INSERTION SORT and a BUBBLE SORT for keeping this leaderboard sorted. Your answer should:\n• explain how each algorithm works,\n• compare the two in terms of how many comparisons and movements they make on this almost-sorted list when one item changes,\n• recommend, with justification, which algorithm is more suitable for this scenario.",
          marks: 6,
          input: "text", textTall: true,
          type: "ai",
          markScheme:
            "LEVELS-BASED. Levels: 5–6 — both algorithms accurately described; comparison makes specific reference to behaviour on near-sorted data citing approximate numbers of comparisons / movements; reasoned recommendation explicitly linked to BOTH list size (50,000) AND single-item-change update pattern; well-structured technical language. 3–4 — both described, at least one clear point of comparison, recommendation given but justification partial or generic. 1–2 — one algorithm only, or both superficial; little or no comparison; recommendation missing or unjustified. 0 — no creditable response.\n\nIndicative content: Insertion sort builds the sorted list one element at a time, shifting elements past larger ones; on a near-sorted list the misplaced item needs only a few moves. Bubble sort with early-exit still requires at least one full pass (49,999 comparisons) to confirm no swaps; insertion sort can finish in proportional-to-distance-moved work. Recommendation: insertion sort, because a single mis-placed score in 50,000 fits its best case — repositioning is cheap and the rest of the list is already in order.",
        },
      ],
    },
  ];

  // ------------------- RENDERING -------------------

  function buildPart(part) {
    const wrap = el("div", { class: "part", id: `part-${part.id}` });
    const head = el("div", { class: "part-head" },
      el("span", { class: "part-label" }, part.label),
      el("span", { class: "part-marks" }, `${part.marks} mark${part.marks === 1 ? "" : "s"}`),
    );
    wrap.appendChild(head);

    const txt = el("div", { class: "part-text" });
    txt.innerHTML = escHtml(part.text).replace(/\n/g, "<br>");
    wrap.appendChild(txt);

    // Input
    if (part.input === "radio") {
      const opts = el("div", { class: "options" });
      for (const choice of part.options.choices) {
        opts.appendChild(el("label", {},
          el("input", { type: "radio", name: `q-${part.id}`, value: choice }),
          el("span", {}, choice),
        ));
      }
      wrap.appendChild(opts);
    } else if (part.input === "matrix") {
      wrap.appendChild(buildMatrix(part));
    } else {
      const ta = el("textarea", {
        class: (part.input === "code" ? "code " : "") + (part.textTall ? "tall" : ""),
        rows: part.textTall ? 8 : 3,
        placeholder: part.input === "code" ? "Write your code or pseudocode here…" : "Type your answer here…",
      });
      wrap.appendChild(ta);
    }

    if (part.options?.hint) {
      wrap.appendChild(el("p", { class: "part-hint" }, part.options.hint));
    }

    // Action row
    const actions = el("div", { class: "part-actions" });
    const isAI = part.type === "ai";
    const checkBtn = el("button",
      { class: "check-btn" + (isAI ? " ai" : "") },
      isAI ? "Get AI feedback" : "Check answer"
    );
    checkBtn.addEventListener("click", () => handleCheck(part, wrap, checkBtn));
    actions.appendChild(checkBtn);

    if (part.type === "local" && part.options?.modelAnswer) {
      const reveal = el("button", { class: "reveal-btn" }, "Show model answer");
      reveal.addEventListener("click", () => {
        const fb = wrap.querySelector(".feedback");
        if (fb && fb.querySelector(".fb-model")) return;
        renderModel(wrap, part.options.modelAnswer);
      });
      actions.appendChild(reveal);
    }

    wrap.appendChild(actions);
    return wrap;
  }

  function buildMatrix(part) {
    const m = part.matrix;
    const wrap = el("div", {});
    if (part.imageId) {
      const fig = el("figure", { class: "diagram" });
      fig.appendChild(el("img", { src: svgInlineUri(part.imageId), alt: "Graph" }));
      wrap.appendChild(fig);
    }

    const t = el("table", { class: "matrix" });
    // Header row: empty, then col labels
    const thead = el("tr", {}, el("th", {}, ""));
    for (const c of m.cols) thead.appendChild(el("th", {}, c));
    t.appendChild(thead);

    // For Q11 full-adder we render the input combination column + S + Cout
    if (m.tableLabels?.showABC) {
      // headers above are: "" S Cout — shift
      // remove first empty cell, rebuild
      while (thead.firstChild) thead.removeChild(thead.firstChild);
      thead.appendChild(el("th", {}, m.tableLabels.row || "A B C"));
      for (const c of m.cols) thead.appendChild(el("th", {}, c));
      // body: each row is a 3-bit combo
      let cellIdx = 0;
      for (const r of m.rows) {
        const tr = el("tr", {});
        tr.appendChild(el("td", { class: "rowlabel" }, r.split("").join(" ")));
        for (let c = 0; c < m.cols.length; c++) {
          const td = el("td", {});
          td.appendChild(el("input", { type: "text", class: "matrix-cell", "data-idx": String(cellIdx), maxlength: "1" }));
          tr.appendChild(td);
          cellIdx++;
        }
        t.appendChild(tr);
      }
    } else {
      // Adjacency matrix style
      let cellIdx = 0;
      for (let ri = 0; ri < m.rows.length; ri++) {
        const tr = el("tr", {});
        tr.appendChild(el("td", { class: "rowlabel" }, m.rows[ri]));
        for (let ci = 0; ci < m.cols.length; ci++) {
          if (ri === ci) {
            tr.appendChild(el("td", { class: "diag" }, "—"));
          } else {
            const td = el("td", {});
            td.appendChild(el("input", { type: "text", class: "matrix-cell", "data-idx": String(cellIdx), maxlength: "1" }));
            tr.appendChild(td);
            cellIdx++;
          }
        }
        t.appendChild(tr);
      }
    }
    wrap.appendChild(t);
    return wrap;
  }

  function buildQuestion(q) {
    const wrap = el("div", { class: "question", id: `q-${q.num}` });
    const head = el("div", { class: "q-head" },
      el("div", { class: "q-num" },
        "Question ", el("span", {}, "·"), ` ${q.num}`),
      el("div", { class: "q-topic" }, q.topic),
      el("div", { class: "q-marks" }, `Total: ${q.totalMarks} marks`),
    );
    wrap.appendChild(head);

    const body = el("div", { class: "q-body" });

    if (q.intro) {
      const intro = el("div", {});
      intro.innerHTML = escHtml(q.intro).replace(/\n/g, "<br>");
      body.appendChild(intro);
    }

    if (q.code && q.code.length) {
      const pre = el("pre", { class: "code" });
      pre.textContent = q.code.join("\n");
      body.appendChild(pre);
    }

    if (q.hasImage) {
      const fig = el("figure", { class: "diagram" });
      fig.appendChild(el("img", { src: svgInlineUri(q.hasImage), alt: "Tree diagram" }));
      body.appendChild(fig);
    }

    for (const p of q.parts) body.appendChild(buildPart(p));

    wrap.appendChild(body);
    return wrap;
  }

  // ------------------- HANDLERS -------------------

  async function handleCheck(part, partRoot, btn) {
    // Clear existing feedback
    const old = partRoot.querySelector(".feedback");
    if (old) old.remove();
    const oldErr = partRoot.querySelector(".error-msg");
    if (oldErr) oldErr.remove();

    const ans = collectAnswer(part);
    if (
      (Array.isArray(ans) && ans.every(c => !c?.trim()))
      || (!Array.isArray(ans) && !ans?.toString().trim())
    ) {
      partRoot.appendChild(el("div", { class: "error-msg" }, "Please write or select an answer first."));
      return;
    }

    if (part.type === "local") {
      // Matrix marker needs the expected values from part.matrix
      const opts = part.marker === "matrix"
        ? { ...part.options, expected: part.matrix.expected }
        : part.options;
      const result = markers[part.marker](ans, opts);
      renderFeedback(partRoot, part, result, false);
      saveProgress(part, result.mark);
      return;
    }

    // AI
    btn.disabled = true;
    const loader = el("div", { class: "ai-loader" },
      el("div", { class: "dot" }), el("div", { class: "dot" }), el("div", { class: "dot" }),
      el("span", {}, "Marking your answer…")
    );
    partRoot.appendChild(loader);
    try {
      const result = await aiMark(part);
      loader.remove();
      renderFeedback(partRoot, part, result, true);
      saveProgress(part, result.mark);
    } catch (e) {
      loader.remove();
      partRoot.appendChild(el("div", { class: "error-msg" }, "AI feedback failed: " + e.message));
    } finally {
      btn.disabled = false;
    }
  }

  function renderFeedback(partRoot, part, result, isAI) {
    const fb = el("div", { class: "feedback " + (isAI ? "ai " : "") + (result.status || "") });
    const head = el("div", { class: "fb-head" },
      el("div", { class: "fb-mark" },
        `${result.mark}`,
        el("span", { class: "out-of" }, ` / ${result.outOf}`)
      ),
      el("div", { class: "fb-status " + (result.status || "") }, statusLabel(result.status)),
    );
    fb.appendChild(head);

    if (result.summary) {
      fb.appendChild(el("p", { class: "fb-summary" }, result.summary));
    }
    if (result.strengths && result.strengths.length) {
      fb.appendChild(el("div", { class: "fb-section-label" }, "What worked"));
      const ul = el("ul", { class: "fb-list" });
      for (const s of result.strengths) ul.appendChild(el("li", {}, s));
      fb.appendChild(ul);
    }
    if (result.improvements && result.improvements.length) {
      fb.appendChild(el("div", { class: "fb-section-label" }, "Improve next time"));
      const ul = el("ul", { class: "fb-list" });
      for (const s of result.improvements) ul.appendChild(el("li", {}, s));
      fb.appendChild(ul);
    }
    if (result.modelAnswer) {
      fb.appendChild(el("div", { class: "fb-model" }, result.modelAnswer));
    }

    partRoot.classList.add("feedback-shown");
    if (result.status === "correct") partRoot.classList.add("answered");
    partRoot.appendChild(fb);
  }

  function renderModel(partRoot, modelText) {
    const existing = partRoot.querySelector(".feedback");
    if (existing) {
      const m = el("div", { class: "fb-model" }, modelText);
      existing.appendChild(m);
    } else {
      const fb = el("div", { class: "feedback" });
      fb.appendChild(el("div", { class: "fb-model" }, modelText));
      partRoot.appendChild(fb);
    }
  }

  function statusLabel(s) {
    return ({ correct: "Correct", partial: "Partial", incorrect: "Needs work" })[s] || "Marked";
  }

  // ------------------- PROGRESS / STORAGE -------------------

  const STORAGE_KEY = "p4-progress-v1";
  const ANSWER_KEY  = "p4-answers-v1";

  let progress = loadProgress();

  function loadProgress() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    } catch { return {}; }
  }

  function saveProgress(part, mark) {
    progress[part.id] = { mark, outOf: part.marks, ts: Date.now() };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
    updateProgressPill();
  }

  function updateProgressPill() {
    const total = Object.values(progress).reduce((s, p) => s + (p.mark || 0), 0);
    $("#prog-marks").textContent = total;
  }

  // Save/restore textarea contents and radio/matrix selections
  function persistAnswers() {
    const data = {};
    for (const ta of document.querySelectorAll(".part textarea, .part input[type=text]")) {
      const partRoot = ta.closest(".part");
      if (!partRoot) continue;
      const partId = partRoot.id.replace("part-", "");
      const cells = partRoot.querySelectorAll("input.matrix-cell");
      if (cells.length) {
        data[partId] = [...cells].map(c => c.value);
      } else if (ta.value) {
        data[partId] = ta.value;
      }
    }
    for (const r of document.querySelectorAll(".part input[type=radio]:checked")) {
      const partRoot = r.closest(".part");
      const partId = partRoot.id.replace("part-", "");
      data[partId] = r.value;
    }
    localStorage.setItem(ANSWER_KEY, JSON.stringify(data));
  }

  function restoreAnswers() {
    let data;
    try { data = JSON.parse(localStorage.getItem(ANSWER_KEY) || "{}"); } catch { return; }
    for (const [partId, val] of Object.entries(data)) {
      const root = document.getElementById(`part-${partId}`);
      if (!root) continue;
      if (Array.isArray(val)) {
        const cells = root.querySelectorAll("input.matrix-cell");
        cells.forEach((c, i) => { if (val[i] != null) c.value = val[i]; });
      } else {
        const ta = root.querySelector("textarea, input[type=text]");
        if (ta) { ta.value = val; return; }
        const radio = root.querySelector(`input[type=radio][value="${cssEscape(val)}"]`);
        if (radio) radio.checked = true;
      }
    }
  }

  function cssEscape(s) {
    return s.replace(/"/g, '\\"');
  }

  // ------------------- INIT -------------------

  function escHtml(s) {
    return (s || "").toString()
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function start() {
    const main = $("#paper-main");
    main.innerHTML = "";
    for (const q of QUESTIONS) main.appendChild(buildQuestion(q));

    // End banner
    const end = el("div", { class: "end-banner" },
      el("h2", {}, "End of paper"),
      el("p", { class: "end-note" }, "Mark each answer to see your running total. Reset at any time from the top of the page."),
      el("div", { class: "total-mark", id: "final-mark" },
        "0", el("span", { class: "of" }, " / 85")
      ),
    );
    main.appendChild(end);

    // Show paper, hide cover
    $("#cover").classList.add("hidden");
    $("#masthead").classList.remove("hidden");
    main.classList.remove("hidden");

    restoreAnswers();
    updateProgressPill();

    // Persist on changes (debounced)
    let t;
    document.addEventListener("input", () => {
      clearTimeout(t); t = setTimeout(persistAnswers, 250);
    });
    document.addEventListener("change", persistAnswers);
  }

  function reset() {
    if (!confirm("Reset all answers and feedback? This cannot be undone.")) return;
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(ANSWER_KEY);
    progress = {};
    location.reload();
  }

  // Wire up cover/start
  document.addEventListener("DOMContentLoaded", () => {
    $("#start-btn").addEventListener("click", start);
    $("#reset-btn").addEventListener("click", reset);

    // If they've already started (have answers stored), skip cover
    if (Object.keys(loadProgress()).length || localStorage.getItem(ANSWER_KEY)) {
      start();
    }

    // Keep the running total updated when feedback re-renders
    const observer = new MutationObserver(() => {
      const fm = document.getElementById("final-mark");
      if (!fm) return;
      const total = Object.values(progress).reduce((s, p) => s + (p.mark || 0), 0);
      fm.firstChild.textContent = String(total);
    });
    observer.observe(document.body, { subtree: true, childList: true });
  });

})();
