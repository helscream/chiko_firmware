const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "actions.html"), "utf8");
const start = html.indexOf("function splitScriptArguments(");
const end = html.indexOf("function scriptValue(", start);
assert.ok(start >= 0 && end > start);
const scope = {
  routineNames: ["enter", "loop", "exit"],
  jointNames: ["Left foot", "Right foot", "Left leg", "Right leg"],
  jointMaxAngles: [90, 90, 90, 90],
  eyesOptions: [["Straight", 0], ["Left", 1], ["Right", 2], ["Up", 3],
    ["Down", 4], ["Happy", 5], ["Sleepy", 6], ["Blink", 7]],
};
vm.runInNewContext(html.slice(start, end), scope);

test("script parses joint, eye and saved-face commands into action data", () => {
  const parsed = scope.parseActionScript([
    'move("Left foot", -20, 50, 25, 30, true);',
    'eyes("Happy")',
    "face(2)",
  ].join("\n"));
  assert.equal(parsed.entries.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.entries.map(entry => entry.command))), [
    {type: "joint", target: 0, angle: -20, speed: 50, easeIn: 25, easeOut: 30, blocking: true},
    {type: "eyes", target: 5},
    {type: "face", target: 1},
  ]);
  assert.deepEqual(Array.from(parsed.lineEntries), [0, 1, 2]);
});

test("script comments and group headings retain their position without becoming commands", () => {
  const parsed = scope.parseActionScript([
    "// routine description",
    'move("Right foot", 10, 25, 0, 0, false) // step forward',
    "// group: Balance",
    'eyes("Straight")',
  ].join("\n"));
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.entries)), [
    {type: "command", command: {type: "joint", target: 1, angle: 10,
      speed: 25, easeIn: 0, easeOut: 0, blocking: false}, comment: "step forward"},
    {type: "separator", text: "Balance"},
    {type: "command", command: {type: "eyes", target: 0}, comment: ""},
  ]);
  assert.deepEqual(Array.from(parsed.lineEntries), [undefined, 0, 1, 2]);
});

test("one action script maps its three functions and runnable lines independently", () => {
  const parsed = scope.parseActionProgram([
    "function enter() {",
    '  eyes("Happy")',
    "}",
    "",
    "function loop() {",
    '  move("Left foot", 10, 50, 0, 0, false)',
    "}",
    "",
    "function exit() {",
    '  eyes("Straight")',
    "}",
  ].join("\n"));
  assert.equal(parsed.programs.enter.entries[0].command.type, "eyes");
  assert.equal(parsed.programs.loop.entries[0].command.type, "joint");
  assert.equal(parsed.programs.exit.entries[0].command.target, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.lineEntries[1])),
    {routine: "enter", entryIndex: 0});
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.lineEntries[5])),
    {routine: "loop", entryIndex: 0});
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.lineEntries[9])),
    {routine: "exit", entryIndex: 0});
});

test("next-step lookup skips comments and group labels and advances by function", () => {
  const start = html.indexOf("function nextScriptCommandLine(");
  const end = html.indexOf("function executeNextScriptLine(", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(html.slice(start, end), scope);
  const program=scope.parseActionProgram([
    "function enter() {", '  eyes("Happy")', "  // group: pause",
    '  eyes("Straight")', "}", "function loop() {",
    '  move("Left foot", 10, 50, 0, 0, false)', "}",
    "function exit() {", '  eyes("Straight")', "}",
  ].join("\n"));
  assert.equal(scope.nextScriptCommandLine(program,1),3);
  assert.equal(scope.nextScriptCommandLine(program,3),6);
  assert.equal(scope.nextScriptCommandLine(program,6),9);
  assert.equal(scope.nextScriptCommandLine(program,9),-1);
});

test("script execution stays in loop until stop emulation enters exit", () => {
  const start=html.indexOf("function scriptRoutineForExecution(");
  const end=html.indexOf("function selectScriptLine(",start);
  assert.ok(start>=0&&end>start);
  const source=[
    "function enter() {",'  eyes("Happy")',"}",
    "function loop() {",'  eyes("Straight")',"}",
    "function exit() {",'  eyes("Down")',"}",
  ].join("\n");
  vm.runInNewContext(html.slice(start,end),scope);
  const routineStart=html.indexOf("function scriptRoutineAtLine(");
  const routineEnd=html.indexOf("function scriptIndentForNextLine(",routineStart);
  vm.runInNewContext(html.slice(routineStart,routineEnd),scope);
  const program=scope.parseActionProgram(source);
  assert.deepEqual(Array.from(scope.scriptExecutionLines(program,1,source,false)),[1,4]);
  assert.deepEqual(Array.from(scope.scriptExecutionLines(program,4,source,false)),[4]);
  assert.deepEqual(Array.from(scope.scriptExecutionLines(program,7,source,false)),[4]);
  assert.deepEqual(Array.from(scope.scriptExecutionLines(program,4,source,true)),[7]);
  assert.deepEqual(Array.from(scope.scriptExecutionLines(program,6,source,true)),[7]);
  assert.equal(scope.nextScriptExecutionCommandLine(program,1,source,false),4);
  assert.equal(scope.nextScriptExecutionCommandLine(program,4,source,false),4);
  assert.equal(scope.nextScriptExecutionCommandLine(program,4,source,true),7);
  assert.equal(scope.nextScriptExecutionCommandLine(program,6,source,true),7);
  assert.equal(scope.nextScriptExecutionCommandLine(program,7,source,true),-1);
});

test("selecting a script step moves the caret and scrolls the line into view", () => {
  const start=html.indexOf("function selectScriptLine(");
  const end=html.indexOf("function executeNextScriptLine(",start);
  assert.ok(start>=0&&end>start);
  const scrolls=[];
  const selectScope={
    getComputedStyle:()=>({lineHeight:"20px"}),
    window:{innerHeight:100,scrollBy:options=>scrolls.push(options)},
    renderScriptEditor:()=>{},
  };
  vm.runInNewContext(html.slice(start,end),selectScope);
  const source='function enter() {\n  eyes("Happy")\n}';
  const textarea={
    value:source,selectionStart:0,scrollTop:0,focus(){this.focused=true;},
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;},
  };
  const grid={getBoundingClientRect:()=>({top:50})};
  const editor={querySelector:selector=>selector===".script-input"?textarea:grid};
  selectScope.selectScriptLine(editor,1);
  assert.equal(textarea.selectionStart,source.indexOf("eyes"));
  assert.equal(textarea.focused,true);
  assert.deepEqual(JSON.parse(JSON.stringify(scrolls[0])),{top:30,behavior:"smooth"});
});

test("breakpoint highlights stay aligned with the editor scroll position", () => {
  const start=html.indexOf("function scriptCurrentLineIndex(");
  const end=html.indexOf("function renderScriptEditor(",start);
  assert.ok(start>=0&&end>start);
  const updateScope={getComputedStyle:()=>({lineHeight:"20px"})};
  vm.runInNewContext(html.slice(start,end),updateScope);
  const textarea={value:"a\nb\nc\nd",selectionStart:6,scrollTop:10};
  const current={style:{}};
  const breakpoint={dataset:{lineIndex:"1"},style:{}};
  const editor={
    querySelector:()=>textarea,
    querySelectorAll:()=>[breakpoint],
  };
  editor.querySelector=(selector)=>selector===".script-input"?textarea:current;
  updateScope.updateScriptCurrentLine(editor);
  assert.equal(current.style.transform,"translateY(50px)");
  assert.equal(breakpoint.style.transform,"translateY(10px)");
});

test("run-until-breakpoint selects executable lines before the next breakpoint", () => {
  const start=html.indexOf("function scriptRunUntilBreakpointLines(");
  const end=html.indexOf("function selectScriptLine(",start);
  assert.ok(start>=0&&end>start);
  const routineStart=html.indexOf("function scriptRoutineAtLine(");
  const routineEnd=html.indexOf("function scriptIndentForNextLine(",routineStart);
  vm.runInNewContext(html.slice(routineStart,routineEnd),scope);
  vm.runInNewContext(html.slice(start,end),scope);
  const source=[
    "function enter() {",'  eyes("Happy")','  eyes("Straight")',
    '  eyes("Down")',"}","function loop() {",
    '  move("Left foot", 10, 50, 0, 0, false)',"}",
    "function exit() {",'  eyes("Straight")',"}",
  ].join("\n");
  const program=scope.parseActionProgram(source);
  const untilThird=scope.scriptRunUntilBreakpointLines(program,1,new Set([3]),source,false);
  assert.deepEqual(JSON.parse(JSON.stringify(untilThird)),
    {lines:[1,2],breakpointLine:3,repeatLines:[]});
  const atFirst=scope.scriptRunUntilBreakpointLines(program,0,new Set([1]),source,false);
  assert.deepEqual(JSON.parse(JSON.stringify(atFirst)),
    {lines:[],breakpointLine:1,repeatLines:[]});
  const continuing=scope.scriptRunUntilBreakpointLines(program,1,new Set([1]),source,false);
  assert.deepEqual(JSON.parse(JSON.stringify(continuing)),
    {lines:[1,2,3,6],breakpointLine:-1,repeatLines:[6]});
  const loopSource=[
    "function enter() {","}", "function loop() {",'  eyes("Happy")',"}",
    "function exit() {","}",
  ].join("\n");
  const loopProgram=scope.parseActionProgram(loopSource);
  assert.deepEqual(JSON.parse(JSON.stringify(
    scope.scriptRunUntilBreakpointLines(loopProgram,3,new Set(),loopSource,false))),
  {lines:[3],breakpointLine:-1,repeatLines:[3]});
  assert.deepEqual(JSON.parse(JSON.stringify(
    scope.scriptRunUntilBreakpointLines(loopProgram,3,new Set([3]),loopSource,false))),
  {lines:[3],breakpointLine:3,repeatLines:[]});
});

test("run-until-blocking includes the next blocking command and stops there", () => {
  const start=html.indexOf("function scriptRunUntilBreakpointLines(");
  const end=html.indexOf("function selectScriptLine(",start);
  assert.ok(start>=0&&end>start);
  const routineStart=html.indexOf("function scriptRoutineAtLine(");
  const routineEnd=html.indexOf("function scriptIndentForNextLine(",routineStart);
  vm.runInNewContext(html.slice(routineStart,routineEnd),scope);
  vm.runInNewContext(html.slice(start,end),scope);
  const source=[
    "function enter() {",
    '  eyes("Happy")',
    '  move("Left foot", 10, 50, 0, 0, false)',
    '  move("Right foot", 10, 50, 0, 0, true)',
    '  eyes("Straight")',
    "}",
    "function loop() {",
    '  eyes("Down")',
    '  move("Left foot", 10, 50, 0, 0, true)',
    "}",
    "function exit() {",
    '  eyes("Straight")',
    "}",
  ].join("\n");
  const program=scope.parseActionProgram(source);
  assert.deepEqual(JSON.parse(JSON.stringify(
    scope.scriptRunUntilBlockingLines(program,1,source,false))),
  {lines:[1,2,3],blockingLine:3,repeatLines:[]});
  assert.deepEqual(JSON.parse(JSON.stringify(
    scope.scriptRunUntilBlockingLines(program,3,source,false))),
  {lines:[4,7,8],blockingLine:8,repeatLines:[]});
  assert.deepEqual(JSON.parse(JSON.stringify(
    scope.scriptRunUntilBlockingLines(program,4,source,false))),
  {lines:[4,7,8],blockingLine:8,repeatLines:[]});
  assert.deepEqual(JSON.parse(JSON.stringify(
    scope.scriptRunUntilBlockingLines(program,10,source,true))),
  {lines:[11],blockingLine:-1,repeatLines:[]});
  assert.deepEqual(JSON.parse(JSON.stringify(
    scope.scriptRunUntilBlockingLines(program,12,source,true))),
  {lines:[],blockingLine:-1,repeatLines:[]});
  const singleBlockingSource=[
    "function enter() {","}",
    "function loop() {",'  move("Left foot", 10, 50, 0, 0, true)',"}",
    "function exit() {","}",
  ].join("\n");
  const singleBlockingProgram=scope.parseActionProgram(singleBlockingSource);
  assert.deepEqual(JSON.parse(JSON.stringify(scope.scriptRunUntilBlockingLines(
    singleBlockingProgram,2,singleBlockingSource,false))),
  {lines:[3],blockingLine:3,repeatLines:[]});
  assert.deepEqual(JSON.parse(JSON.stringify(scope.scriptRunUntilBlockingLines(
    singleBlockingProgram,3,singleBlockingSource,false))),
  {lines:[3],blockingLine:3,repeatLines:[]});
  assert.deepEqual(JSON.parse(JSON.stringify(scope.scriptRunUntilBlockingLines(
    singleBlockingProgram,5,singleBlockingSource,true))),
  {lines:[],blockingLine:-1,repeatLines:[]});
  const nonBlockingSource=[
    "function enter() {","}", "function loop() {",'  eyes("Happy")',"}",
    "function exit() {","}",
  ].join("\n");
  const nonBlockingProgram=scope.parseActionProgram(nonBlockingSource);
  assert.deepEqual(JSON.parse(JSON.stringify(scope.scriptRunUntilBlockingLines(
    nonBlockingProgram,3,nonBlockingSource,false))),
  {lines:[3],blockingLine:-1,repeatLines:[3]});
});

test("script editor enforces the 99-line limit and tracks the selected line", () => {
  const start = html.indexOf("function scriptLineCount(");
  const end = html.indexOf("function updateScriptCurrentLine(", start);
  assert.ok(start >= 0 && end > start);
  vm.runInNewContext(html.slice(start, end), scope);
  assert.equal(scope.scriptLineCount(Array(99).fill("line").join("\n")),99);
  assert.equal(scope.scriptLineCount(Array(100).fill("line").join("\n")),100);
  assert.equal(scope.wouldExceedScriptLineLimit(100,99),true);
  assert.equal(scope.wouldExceedScriptLineLimit(99,100),false);
  const source="line one\nline two\nline three";
  assert.equal(scope.scriptCurrentLineIndex(source,source.indexOf("line two")),1);
});

test("function parsing reports malformed bodies at their editor line", () => {
  assert.throws(() => scope.parseActionProgram([
    "function enter() {", "  walk()", "}", "function loop() {", "}",
    "function exit() {", "}",
  ].join("\n")), /Line 2 \(enter\): use move/);
  assert.throws(() => scope.parseActionProgram("function enter() {\n}"),
    /Missing function loop\(\)/);
});

test("script indentation follows function bodies and closes back to the function level", () => {
  const start = html.indexOf("function scriptRoutineAtLine(");
  const end = html.indexOf("function makeActionScriptEditor(", start);
  const indentScope = {routineNames: ["enter", "loop", "exit"]};
  vm.runInNewContext(html.slice(start, end), indentScope);
  const source = "function enter() {\n  eyes(\"Happy\")\n}";
  assert.equal(indentScope.scriptIndentForNextLine(source, source.indexOf("{")+1), "  ");
  assert.equal(indentScope.scriptIndentForNextLine(source, source.indexOf("eyes")+13), "  ");
  assert.equal(indentScope.scriptIndentForNextLine(source, source.indexOf("}")+1), "");
});

test("script reports malformed syntax and rejects unsafe motion values", () => {
  assert.throws(() => scope.parseActionScript('move("Left foot", 0, 101, 0, 0, false)'),
    /Line 1: angle exceeds its limit/);
  assert.throws(() => scope.parseActionScript('eyes("Surprised")'), /Line 1: choose Straight/);
  assert.throws(() => scope.parseActionScript("move(Left foot, 0, 50, 0, 0, false)"),
    /Line 1: Use a quoted string/);
  assert.throws(() => scope.parseActionScript("walk()"), /Line 1: use move/);
  assert.throws(() => scope.parseActionScript("// group: " + "x".repeat(81)),
    /group headings must be 80 characters or fewer/);
  assert.throws(() => scope.parseActionScript(Array(13).fill('eyes("Straight")').join("\n")),
    /limited to 12 commands/);
});

test("syntax highlighting escapes script text without corrupting quoted strings", () => {
  const start = html.indexOf("function scriptHighlight(");
  const end = html.indexOf("function scriptSuggestionsFor(", start);
  const highlightScope = {};
  vm.runInNewContext(html.slice(start, end), highlightScope);
  const highlighted = highlightScope.scriptHighlight('eyes("<Happy>") // note');
  assert.match(highlighted, /class="script-token-string">&quot;&lt;Happy&gt;&quot;<\/span>/);
  assert.match(highlighted, /class="script-token-comment">\/\/ note<\/span>/);
  assert.doesNotMatch(highlighted, /&quot<span>/);
});

test("command completion suggests functions and context-specific arguments", () => {
  const start = html.indexOf("function scriptArgumentContext(");
  const end = html.indexOf("function renderScriptEditor(", start);
  const suggestionScope = {
    jointNames: ["Left foot", "Right foot", "Left leg", "Right leg"],
    eyesOptions: [["Straight", 0], ["Left", 1], ["Right", 2], ["Up", 3],
      ["Down", 4], ["Happy", 5], ["Sleepy", 6], ["Blink", 7]],
  };
  vm.runInNewContext(html.slice(start, end), suggestionScope);
  const commands = suggestionScope.scriptSuggestionsFor("  mo", 4);
  assert.equal(commands[0].value, "move()");
  assert.equal(commands[0].caret, 5);
  assert.deepEqual(JSON.parse(JSON.stringify(
    suggestionScope.scriptSuggestionsFor('  move("Left foot", 0, 50, 0, 0, f)',
      '  move("Left foot", 0, 50, 0, 0, f)'.indexOf("f)")+1)
      .map(item=>item.value))), ["false"]);
  assert.deepEqual(JSON.parse(JSON.stringify(
    suggestionScope.scriptSuggestionsFor('  eyes("Ha")', 10).map(item=>item.value))),
  ['"Happy"']);
  const parameterContext=suggestionScope.scriptArgumentContext(
    "  move(\"Left foot\", 15, ", "  move(\"Left foot\", 15, ".length);
  assert.equal(suggestionScope.scriptParameterHint(parameterContext),
    "Speed in percent (1 to 100)");
  assert.equal(suggestionScope.scriptInputMode(parameterContext), "numeric");
  assert.equal(suggestionScope.scriptEnterKeyHint(parameterContext), "next");
  assert.equal(suggestionScope.scriptInputMode(
    suggestionScope.scriptArgumentContext('  eyes("Happy")', 9)), "text");
  assert.equal(suggestionScope.scriptEnterKeyHint(
    suggestionScope.scriptArgumentContext('  eyes("Happy")', 9)), "done");
});
