const fs = require("node:fs");
const path = require("node:path");
const robot = "root.child('robots').child($robotId)";
const index = "root.child('users').child(auth.uid).child('robotIds').child($robotId)";
const member = `${robot}.child('members').child(auth.uid)`;
const invitation = `root.child('invitationsByCode').child(${index}.val())`;
const owner = `${robot}.child('ownerUid').val() === auth.uid`;
const legacy = `(${member}.child('role').val() === 'admin' || ${member}.child('role').val() === 'member')`;
const invited = `(${index}.isString() && ${invitation}.child('robotId').val() === $robotId && (${invitation}.child('role').val() === 'admin' || ${invitation}.child('role').val() === 'member') && ${invitation}.child('expiresAt').val() > now)`;
const allowed = `(auth != null && (${owner} || ${legacy} || ${invited}))`;
const admin = `(auth != null && (${owner} || ${member}.child('role').val() === 'admin' || (${invited} && ${invitation}.child('role').val() === 'admin')))`;
const device = "(auth != null && auth.uid === $robotId)";
const read = `(${device} || ${allowed})`;
const oldAuthor = `(data.child('createdBy').val() === auth.uid || (!data.child('createdBy').exists() && ${owner}))`;
const itemWrite = `${robot}.child('config').child('collectionsVersion').val() === 1 && (${admin} || (${allowed} && (!data.exists() || ${oldAuthor})))`;
const itemAuthor = `((!newData.child('modifiedBy').exists() || (auth != null && newData.child('modifiedBy').val() === auth.uid)) && ((!data.exists() && newData.child('createdBy').val() === auth.uid) || (data.exists() && (data.child('createdBy').exists() ? newData.child('createdBy').val() === data.child('createdBy').val() : newData.child('createdBy').val() === ${robot}.child('ownerUid').val()))))`;
const commonName = "$slot.matches(/^[0-5]$/) && newData.child('name').isString() && newData.child('name').val().matches(/^[A-Za-z0-9 _-]{1,24}$/)";
const number = (path, min, max) => `newData.child('${path}').isNumber() && newData.child('${path}').val() >= ${min} && newData.child('${path}').val() <= ${max} && newData.child('${path}').val() % 1 === 0`;
const idx12 = "$n.matches(/^([0-9]|1[01])$/)";
const commandRobot = "newData.parent().parent().parent().parent().parent()";
const limit = `${commandRobot}.child('config/settings/jointMaxAngles').child('' + newData.child('target').val())`;
const command = `${idx12} && newData.hasChildren(['type','target']) && ((${number("target", 0, 3)} && newData.child('type').val() === 'joint' && ${number("angle", -90, 90)} && (!${limit}.exists() || (newData.child('angle').val() <= ${limit}.val() && newData.child('angle').val() >= 0 - ${limit}.val())) && ${number("speed", 1, 100)} && newData.child('blocking').isBoolean()) || (${number("target", 0, 7)} && newData.child('type').val() === 'eyes') || (${number("target", 0, 5)} && newData.child('type').val() === 'face' && ((${device} && !${robot}.child('config').exists()) || (${commandRobot}.child('faceMeta').child('slot' + newData.child('target').val()).exists() && ${commandRobot}.child('faceMeta').child('slot' + newData.child('target').val()).child('deleted').val() !== true))))`;
const itemRobot = "newData.parent().parent().parent()";
const noActReferences = Array.from({length: 6}, (_, i) =>
  Array.from({length: 12}, (_, j) =>
    `${itemRobot}.child('config/acts/${i}/steps/${j}/actionName').val() !== data.child('name').val()`).join(" && ")).join(" && ");
const noActionBindings = [
  ...Array.from({length: 3}, (_, i) => `(${itemRobot}.child('config/playground/buttons/${i}/type').val() !== 1 || ${itemRobot}.child('config/playground/buttons/${i}/actionName').val() !== data.child('name').val())`),
  ...Array.from({length: 4}, (_, i) => `(${itemRobot}.child('config/playground/dpadBindings/${i}/type').val() !== 1 || ${itemRobot}.child('config/playground/dpadBindings/${i}/actionName').val() !== data.child('name').val())`),
  ...Array.from({length: 6}, (_, i) => `(${itemRobot}.child('config/playground/doubleTapBindings/${i}/type').val() !== 1 || ${itemRobot}.child('config/playground/doubleTapBindings/${i}/target').val() !== data.child('name').val())`),
  ...Array.from({length: 8}, (_, i) => `(${itemRobot}.child('config/settings/alarms/${i}/enabled').val() !== true || ${itemRobot}.child('config/settings/alarms/${i}/type').val() !== 'action' || ${itemRobot}.child('config/settings/alarms/${i}/target').val() !== data.child('name').val())`),
].join(" && ");
const noPlaygroundReferences = [
  ...Array.from({length: 3}, (_, i) => `(${itemRobot}.child('config/playground/buttons/${i}/type').val() !== 3 || ${itemRobot}.child('config/playground/buttons/${i}/actName').val() !== data.child('name').val())`),
  ...Array.from({length: 4}, (_, i) => `(${itemRobot}.child('config/playground/dpadBindings/${i}/type').val() !== 3 || ${itemRobot}.child('config/playground/dpadBindings/${i}/actionName').val() !== data.child('name').val())`),
  ...Array.from({length: 6}, (_, i) => `(${itemRobot}.child('config/playground/doubleTapBindings/${i}/type').val() !== 2 || ${itemRobot}.child('config/playground/doubleTapBindings/${i}/target').val() !== data.child('name').val())`),
  ...Array.from({length: 8}, (_, i) => `(${itemRobot}.child('config/settings/alarms/${i}/enabled').val() !== true || ${itemRobot}.child('config/settings/alarms/${i}/type').val() !== 'act' || ${itemRobot}.child('config/settings/alarms/${i}/target').val() !== data.child('name').val())`),
].join(" && ");
const action = {
  ".write": `${itemWrite} && (newData.exists() || (${noActReferences} && ${noActionBindings}))`,
  ".validate": `${commonName} && newData.hasChildren(['name','gestureFace']) && ((${device} && !${robot}.child('config').exists()) || (newData.child('createdBy').isString() && ${itemAuthor})) && ${number("gestureFace", -1, 5)} && newData.child('gestureFace').val() !== 4`,
};
for (const phase of ["enter", "loop", "exit"]) action[phase] = {"$n": {".validate": command}};
const editorNotes = {".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 512"};
action.editorNotes = editorNotes;
const act = {
  ".write": `${itemWrite} && (newData.exists() || (${noPlaygroundReferences}))`,
  ".validate": `${commonName} && newData.hasChildren(['name','steps']) && ((${device} && !${robot}.child('config').exists()) || (newData.child('createdBy').isString() && ${itemAuthor}))`,
  steps: {"$n": {".validate": `${idx12} && newData.hasChildren(['actionName','loopCount','runEnter','runExit']) && newData.child('actionName').isString() && (${[0, 1, 2, 3, 4, 5].map((n) => `newData.parent().parent().parent().parent().child('actions/${n}/name').val() === newData.child('actionName').val()`).join(" || ")}) && ${number("loopCount", 0, 100)} && newData.child('runEnter').isBoolean() && newData.child('runExit').isBoolean() && (!newData.child('faceSlot').exists() || (${number("faceSlot", 0, 5)} && ${robot}.child('state/actFaceVersion').val() === 1 && ${robot}.child('faceMeta').child('slot' + newData.child('faceSlot').val()).exists() && ${robot}.child('faceMeta').child('slot' + newData.child('faceSlot').val()).child('deleted').val() !== true))`}},
  editorNotes,
};
function uniqueItems(gestures) {
  const checks = [];
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) {
    let distinct = `newData.child('${a}/name').val() !== newData.child('${b}/name').val()`;
    if (gestures) distinct += ` && (newData.child('${a}/gestureFace').val() < 0 || newData.child('${a}/gestureFace').val() !== newData.child('${b}/gestureFace').val())`;
    checks.push(`(!newData.child('${a}').exists() || !newData.child('${b}').exists() || (${distinct}))`);
  }
  return checks.join(" && ");
}
const metadata = `${robot}.child('faceMeta').child($slot)`;
const faceAuthor = `(${metadata}.child('createdBy').val() === auth.uid || (!${metadata}.child('createdBy').exists() && ${owner}))`;
const faceWrite = `${robot}.child('state').child('faceStorageVersion').val() === 1 && (${admin} || (${allowed} && (!${metadata}.exists() || ${metadata}.child('deleted').val() === true || ${faceAuthor})))`;
const faceCreated = `((!data.exists() || data.child('deleted').val() === true) ? newData.child('createdBy').val() === auth.uid : (data.child('createdBy').exists() ? newData.child('createdBy').val() === data.child('createdBy').val() : newData.child('createdBy').val() === ${robot}.child('ownerUid').val()))`;
const slotName = "$slot.matches(/^slot[0-5]$/)";
const counts = [0, 1, 2].map((n) => number(`counts/${n}`, 0, 8)).join(" && ");
const total = "(newData.child('counts/0').val() + newData.child('counts/1').val() + newData.child('counts/2').val())";
const durations = Array.from({length: 24}, (_, i) =>
  `(${total} <= ${i} ? !newData.child('durations/${i}').exists() : (${number(`durations/${i}`, 20, 60000)}))`).join(" && ");
const noFaceReferences = Array.from({length: 6}, (_, i) => ["enter", "loop", "exit"].map((phase) =>
  Array.from({length: 12}, (_, j) => {
    const ref = `newData.parent().parent().child('config/actions/${i}/${phase}/${j}')`;
    return `(${ref}.child('type').val() !== 'face' || 'slot' + ${ref}.child('target').val() !== $slot)`;
  }).join(" && ")).join(" && ")).join(" && ") + " && " +
  Array.from({length: 6}, (_, i) => Array.from({length: 12}, (_, j) =>
    `(!newData.parent().parent().child('config/acts/${i}/steps/${j}/faceSlot').exists() || 'slot' + newData.parent().parent().child('config/acts/${i}/steps/${j}/faceSlot').val() !== $slot)`
  ).join(" && ")).join(" && ") + " && " +
  Array.from({length: 6}, (_, i) =>
    `(!newData.parent().parent().child('config/playground/doubleTapBindings/${i}').exists() || newData.parent().parent().child('config/playground/doubleTapBindings/${i}/type').val() !== 3 || 'slot' + newData.parent().parent().child('config/playground/doubleTapBindings/${i}/target').val() !== $slot)`
  ).join(" && ");
const faceMetaRule = `${slotName} && newData.hasChildren(['revision','createdBy']) && (!newData.child('modifiedBy').exists() || (auth != null && newData.child('modifiedBy').val() === auth.uid)) && newData.child('revision').isString() && newData.child('revision').val().matches(/^[A-Za-z0-9_-]{1,63}$/) && newData.child('revision').val() !== data.child('revision').val() && newData.child('previousRevision').val() === data.child('revision').val() && newData.parent().parent().child('faceData').child($slot).child('revision').val() === newData.child('revision').val() && ${faceCreated} && (newData.child('deleted').val() === true ? (${noFaceReferences}) : (newData.hasChildren(['name','counts','durations']) && newData.child('name').isString() && newData.child('name').val().length > 0 && newData.child('name').val().length <= 24 && ${counts} && (newData.child('counts/0').val() + newData.child('counts/1').val() > 0) && ${durations}))`;
const faceNewMeta = "newData.parent().parent().child('faceMeta').child($slot)";
const faceTotal = `(${faceNewMeta}.child('counts/0').val() + ${faceNewMeta}.child('counts/1').val() + ${faceNewMeta}.child('counts/2').val())`;
const frames = Array.from({length: 24}, (_, i) =>
  `(${faceNewMeta}.child('deleted').val() === true || ${faceTotal} <= ${i} ? (!newData.child('frame${i}').exists() && !newData.child('layers${i}').exists()) : (newData.child('frame${i}').exists() && newData.child('layerMeta').exists() === newData.child('layers${i}').exists()))`).join(" && ");
const faceDataRule = `${slotName} && newData.hasChildren(['revision']) && newData.child('revision').isString() && newData.child('revision').val() !== data.child('revision').val() && ${faceNewMeta}.child('revision').val() === newData.child('revision').val() && ${frames}`;
const invitationCode = "root.child('invitationsByCode').child(newData.val())";
const canIndex = `auth != null && auth.uid === $uid && (newData.val() === false || (newData.val() === true && (${owner} || ${legacy} || (!${robot}.child('ownerUid').exists() && auth.token.firebase.sign_in_provider !== 'anonymous' && ${robot}.child('deviceUid').val() === $robotId))) || (newData.isString() && newData.val().matches(/^[A-Z2-9]{10}$/) && ${invitationCode}.child('robotId').val() === $robotId && (${invitationCode}.child('role').val() === 'admin' || ${invitationCode}.child('role').val() === 'member') && ${invitationCode}.child('expiresAt').val() > now))`;
const codeRobot = "root.child('robots').child(newData.child('robotId').val())";
const oldCodeRobot = "root.child('robots').child(data.child('robotId').val())";
const codeIndex = "root.child('users').child(auth.uid).child('robotIds').child(newData.child('robotId').val())";
const oldCodeIndex = "root.child('users').child(auth.uid).child('robotIds').child(data.child('robotId').val())";
const invitedCodeAdmin = `(${codeIndex}.isString() && root.child('invitationsByCode').child(${codeIndex}.val()).child('robotId').val() === newData.child('robotId').val() && root.child('invitationsByCode').child(${codeIndex}.val()).child('role').val() === 'admin' && root.child('invitationsByCode').child(${codeIndex}.val()).child('expiresAt').val() > now)`;
const oldInvitedCodeAdmin = `(${oldCodeIndex}.isString() && root.child('invitationsByCode').child(${oldCodeIndex}.val()).child('robotId').val() === data.child('robotId').val() && root.child('invitationsByCode').child(${oldCodeIndex}.val()).child('role').val() === 'admin' && root.child('invitationsByCode').child(${oldCodeIndex}.val()).child('expiresAt').val() > now)`;
const codeAdmin = `(auth != null && newData.child('robotId').isString() && (${codeRobot}.child('ownerUid').val() === auth.uid || ${codeRobot}.child('members').child(auth.uid).child('role').val() === 'admin' || ${invitedCodeAdmin}))`;
const oldCodeAdmin = `(auth != null && data.child('robotId').isString() && (${oldCodeRobot}.child('ownerUid').val() === auth.uid || ${oldCodeRobot}.child('members').child(auth.uid).child('role').val() === 'admin' || ${oldInvitedCodeAdmin}))`;
const codeWrite = `(${codeAdmin} || (!newData.exists() && ${oldCodeAdmin}))`;
const settings = [
  "(!newData.child('robotName').exists() || (newData.child('robotName').isString() && newData.child('robotName').val().length <= 32 && newData.child('robotName').val().matches(/^[A-Za-z0-9 _-]*[A-Za-z0-9_-][A-Za-z0-9 _-]*$/)))",
  `(!newData.child('servoIdleSeconds').exists() || (${number("servoIdleSeconds", 1, 3600)}))`,
  number("timezoneOffsetMinutes", -720, 840),
  number("daylightOffsetMinutes", -120, 120),
  `newData.child('batteryMinVoltage').isNumber() && newData.child('batteryMinVoltage').val() >= 2.5 && newData.child('batteryMinVoltage').val() <= 4.2`,
  number("maxJointSpeedDegreesPerSecond", 100, 720),
  `((${number("powerButtonOffHoldSeconds", 1, 30)} && ${number("powerButtonOnHoldSeconds", 1, 30)}) || (${number("powerButtonHoldSeconds", 1, 30)}))`,
  "newData.child('powerButtonStopEnabled').isBoolean()",
  "newData.child('powerButtonSleepEnabled').isBoolean()",
  "newData.child('statusLedEnabled').isBoolean()",
  number("statusLedBrightnessPercent", 0, 100),
  "newData.child('statusLedActivityEnabled').isBoolean()",
  ...[0, 1, 2, 3].map((n) => number(`jointMaxAngles/${n}`, 0, 90)),
].join(" && ");
const alarmConfig = "newData.parent().parent().parent()";
const alarmTargetExists = (collection) => `(${Array.from({length: 6}, (_, i) =>
  `${alarmConfig}.child('${collection}/${i}/name').val() === newData.child('target').val()`).join(" || ")})`;
const alarmEntryValidation = `newData.hasChildren(['enabled','time','type','target','runCount','days']) && newData.child('enabled').isBoolean() && newData.child('time').isString() && newData.child('time').val().matches(/^([01][0-9]|2[0-3]):[0-5][0-9]$/) && newData.child('type').isString() && (newData.child('type').val() === 'action' || newData.child('type').val() === 'act') && newData.child('target').isString() && newData.child('target').val().length <= 24 && newData.child('target').val().matches(/^[A-Za-z0-9 _-]*$/) && ${number("runCount", 1, 5)} && ${number("days", 1, 127)} && (newData.child('enabled').val() !== true || (newData.child('type').val() === 'action' && ${alarmTargetExists("actions")}) || (newData.child('type').val() === 'act' && ${alarmTargetExists("acts")}))`;
const alarmSettings = {
  ".validate": "!newData.child('8').exists()",
  "$n": {".validate": "$n.matches(/^[0-7]$/) && " + alarmEntryValidation},
};
const settingsRules = {
  ".validate": settings,
  alarms: alarmSettings,
};
const playgroundConfig = "newData.parent().parent().parent()";
const namedTarget = (collection, property) => `(${[0, 1, 2, 3, 4, 5].map((n) =>
  `${playgroundConfig}.child('${collection}/${n}/name').val() === newData.child('${property}').val()`).join(" || ")})`;
const buttons = {
  ".write": admin,
  ".validate": "newData.hasChildren(['0','1','2']) && !newData.child('3').exists()",
  "$n": {".validate": `$n.matches(/^[0-2]$/) && newData.child('label').isString() && newData.child('label').val().length > 0 && newData.child('label').val().length <= 24 && ${number("type", 0, 3)} && ${number("eyeTarget", 0, 7)} && (newData.child('type').val() !== 1 || ${namedTarget("actions", "actionName")}) && (newData.child('type').val() !== 3 || ${namedTarget("acts", "actName")})`},
};
const bindings = {
  ".write": admin,
  ".validate": "newData.hasChildren(['0','1','2','3']) && !newData.child('4').exists()",
  "$n": {".validate": `$n.matches(/^[0-3]$/) && ${number("type", 0, 3)} && newData.child('type').val() !== 2 && (newData.child('type').val() !== 1 || ${namedTarget("actions", "actionName")}) && (newData.child('type').val() !== 3 || ${namedTarget("acts", "actionName")})`},
};
const doubleTapActionExists = `(${[0, 1, 2, 3, 4, 5].map((n) =>
  `${robot}.child('config/actions/${n}/name').val() === newData.child('target').val()`).join(" || ")})`;
const doubleTapActExists = `(${[0, 1, 2, 3, 4, 5].map((n) =>
  `${robot}.child('config/acts/${n}/name').val() === newData.child('target').val()`).join(" || ")})`;
const doubleTapFaceExists = `(${robot}.child('faceMeta').child('slot' + newData.child('target').val()).exists() && ${robot}.child('faceMeta').child('slot' + newData.child('target').val()).child('deleted').val() !== true)`;
const doubleTapBindings = {
  ".write": allowed,
  ".validate": "newData.hasChildren(['0','1','2','3','4','5']) && !newData.child('6').exists()",
  "$face": {
    ".validate": `$face.matches(/^[0-5]$/) && newData.hasChildren(['type']) && ${number("type", 0, 3)} && (!newData.child('loopCount').exists() || (newData.child('type').val() === 2 ? newData.child('loopCount').val() === 1 : ${number("loopCount", 1, 5)})) && ((newData.child('type').val() === 0 && (!newData.child('target').exists() || newData.child('target').val() === '')) || (newData.child('type').val() === 1 && newData.child('target').isString() && newData.child('target').val().matches(/^[A-Za-z0-9 _-]{1,24}$/) && ${doubleTapActionExists}) || (newData.child('type').val() === 2 && newData.child('target').isString() && newData.child('target').val().matches(/^[A-Za-z0-9 _-]{1,24}$/) && ${doubleTapActExists}) || (newData.child('type').val() === 3 && ${number("target", 0, 5)} && ${doubleTapFaceExists}))`,
    "type": {".validate": "newData.isNumber()"},
    "target": {".validate": "newData.isString() || newData.isNumber()"},
    "loopCount": {".validate": "newData.isNumber()"},
    "$other": {".validate": "false"},
  },
};
const syncConfigCommand = `newData.child('type').val() === 'syncConfig' && newData.child('section').isString() && (newData.child('section').val() === 'settings' || newData.child('section').val() === 'actions' || newData.child('section').val() === 'acts' || newData.child('section').val() === 'playground') && newData.child('revision').isString() && newData.child('revision').val() === ${robot}.child('configRevision').child(newData.child('section').val()).val()`;
const commandWrite = `(${device} && !newData.exists()) || (${allowed} && ((!data.exists() && newData.child('createdBy').val() === auth.uid && (${admin} || newData.child('type').val() === 'remote' || newData.child('type').val() === 'jointPower' || newData.child('type').val() === 'runAction' || newData.child('type').val() === 'runAct' || newData.child('type').val() === 'previewRoutine' || newData.child('type').val() === 'previewAct' || newData.child('type').val() === 'stopAction' || newData.child('type').val() === 'resetPose' || newData.child('type').val() === 'eye' || newData.child('type').val() === 'runFace' || newData.child('type').val() === 'stopFace' || newData.child('type').val() === 'syncFaces' || ${syncConfigCommand})) || (data.exists() && !newData.exists() && data.child('createdBy').val() === auth.uid)))`;
const storeUser = "(auth != null && auth.token.firebase.sign_in_provider !== 'anonymous')";
const storeAuthor = `${storeUser} && newData.child('authorUid').val() === auth.uid && newData.child('authorHandle').val() === root.child('users').child(auth.uid).child('profile').child('screenName').val()`;
const storeCreateDelete = `${storeUser} && ((!data.exists() && ${storeAuthor}) || (data.child('authorUid').val() === auth.uid && !newData.exists()))`;
const storeItemBase = `$id.matches(/^[A-Za-z0-9_-]{1,128}$/) && newData.hasChildren(['name','authorUid','authorHandle','createdAt','content']) && newData.child('name').isString() && newData.child('name').val().length > 0 && newData.child('name').val().length <= 24 && newData.child('authorUid').isString() && newData.child('authorHandle').isString() && newData.child('authorHandle').val().length > 0 && newData.child('authorHandle').val().length <= 32 && newData.child('createdAt').isNumber() && newData.child('createdAt').val() > 0 && (!data.exists() ? ${storeAuthor} : true)`;
const storeFaceValid = (path) => {
  const counts = [0, 1, 2].map((n) =>
    `newData.child('${path}/counts/${n}').isNumber() && newData.child('${path}/counts/${n}').val() >= 0 && newData.child('${path}/counts/${n}').val() <= 8 && newData.child('${path}/counts/${n}').val() % 1 === 0`).join(" && ");
  const total = `(${[0, 1, 2].map((n) => `newData.child('${path}/counts/${n}').val()`).join(" + ")})`;
  const frames = Array.from({length: 24}, (_, n) =>
    `(${total} <= ${n} ? (!newData.child('${path}/frames/${n}').exists() && !newData.child('${path}/durations/${n}').exists()) : (newData.child('${path}/frames/${n}').isString() && newData.child('${path}/frames/${n}').val().length > 0 && newData.child('${path}/frames/${n}').val().length <= 1376 && newData.child('${path}/frames/${n}').val().matches(/^[A-Za-z0-9+\\\\/=]+$/) && newData.child('${path}/durations/${n}').isNumber() && newData.child('${path}/durations/${n}').val() >= 20 && newData.child('${path}/durations/${n}').val() <= 60000))`).join(" && ");
  const totalFrames = `newData.child('${path}/frames').hasChildren(['0']) && (${total} > 1 ? newData.child('${path}/frames').hasChildren(['1']) : !newData.child('${path}/frames/1').exists())`;
  return `newData.child('${path}').hasChildren(['name','counts','durations','frames']) && newData.child('${path}/name').isString() && newData.child('${path}/name').val().length > 0 && newData.child('${path}/name').val().length <= 24 && ${counts} && (newData.child('${path}/counts/0').val() + newData.child('${path}/counts/1').val() > 0) && ${totalFrames} && ${frames}`;
};
const storeVoteRules = {
  "$uid": {
    ".write": `${storeUser} && auth.uid === $uid && auth.uid !== data.parent().parent().child('authorUid').val() && (newData.val() === true || !newData.exists())`,
    ".validate": `${storeUser} && auth.uid === $uid && auth.uid !== newData.parent().parent().child('authorUid').val() && newData.isBoolean() && newData.val() === true`,
  },
};
const storeItems = {};
for (const type of ["faces", "actions", "acts"]) {
  const itemRules = {
    ".write": storeCreateDelete,
    ".validate": storeItemBase,
    "$field": {".validate": "$field === 'name' || $field === 'authorUid' || $field === 'authorHandle' || $field === 'createdAt' || $field === 'content' || $field === 'votes'"},
    votes: storeVoteRules,
  };
  if (type === "faces") {
    itemRules[".validate"] += ` && ${storeFaceValid("content/item")} && newData.child('content/sourceSlot').isNumber() && newData.child('content/sourceSlot').val() >= 0 && newData.child('content/sourceSlot').val() < 6`;
    itemRules.content = {
      "$field": {".validate": "$field === 'item' || $field === 'sourceSlot' || $field === 'dependencies'"},
      item: {
        "$field": {".validate": "$field === 'name' || $field === 'counts' || $field === 'durations' || $field === 'frames' || $field === 'layerMeta' || $field === 'layerFrames'"},
        counts: {"$n": {".validate": "$n.matches(/^[0-2]$/)"}},
        durations: {"$n": {".validate": "$n.matches(/^([0-9]|1[0-9]|2[0-3])$/)"}},
        frames: {"$n": {".validate": "$n.matches(/^([0-9]|1[0-9]|2[0-3])$/)"}},
        layerFrames: {"$n": {".validate": "$n.matches(/^([0-9]|1[0-9]|2[0-3])$/) && newData.isString() && newData.val().length <= 9000"}},
        layerMeta: {".validate": "newData.isString() && newData.val().length <= 1200"},
      },
    };
  } else if (type === "actions") {
    itemRules[".validate"] += ` && newData.child('content/item').hasChildren(['name','gestureFace']) && newData.child('content/item/name').isString() && newData.child('content/item/name').val().matches(/^[A-Za-z0-9 _-]{1,24}$/) && newData.child('content/item/gestureFace').isNumber() && newData.child('content/item/gestureFace').val() >= -1 && newData.child('content/item/gestureFace').val() <= 5 && newData.child('content/item/gestureFace').val() !== 4`;
    itemRules.content = {
      "$field": {".validate": "$field === 'item' || $field === 'dependencies'"},
      item: {
        "$field": {".validate": "$field === 'name' || $field === 'gestureFace' || $field === 'enter' || $field === 'loop' || $field === 'exit' || $field === 'editorNotes'"},
      },
    };
    for (const phase of ["enter", "loop", "exit"]) {
      itemRules.content.item[phase] = {
        "$n": {".validate": "$n.matches(/^([0-9]|1[01])$/)"},
      };
    }
    itemRules.content.item.editorNotes = {
      ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 512",
    };
  } else {
    itemRules[".validate"] += ` && newData.child('content/item/name').isString() && newData.child('content/item/name').val().matches(/^[A-Za-z0-9 _-]{1,24}$/) && newData.child('content/item/steps').hasChildren(['0'])`;
    itemRules.content = {
      "$field": {".validate": "$field === 'item' || $field === 'dependencies'"},
      item: {
        "$field": {".validate": "$field === 'name' || $field === 'steps' || $field === 'editorNotes'"},
        steps: {"$n": {".validate": "$n.matches(/^([0-9]|1[01])$/)"}},
        editorNotes: {
          ".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 512",
        },
      },
    };
  }
  storeItems[type] = {"$id": itemRules};
}
const publicStoreRules = {
  ".read": storeUser,
  profiles: {"$uid": {
    ".write": `${storeUser} && auth.uid === $uid && (!newData.exists() || newData.child('screenName').val() === root.child('users').child(auth.uid).child('profile').child('screenName').val())`,
    ".validate": "newData.hasChildren(['screenName']) && newData.child('screenName').isString() && newData.child('screenName').val().length > 0 && newData.child('screenName').val().length <= 32",
    "$field": {".validate": "$field === 'screenName'"},
  }},
  items: storeItems,
};
const superUser = "(auth != null && root.child('users').child(auth.uid).child('superUser').val() === true)";
const shopAdmin = `(auth != null && (auth.token.shopAdmin === true || root.child('users').child(auth.uid).child('shopAdmin').val() === true || ${superUser}))`;
const storeSettingsRoot = "root.child('robotShop').child('storeSettings')";
const storefrontOpen = `(${storeSettingsRoot}.child('catalogEnabled').val() !== false && ${storeSettingsRoot}.child('maintenanceMode').val() !== true)`;
const storeSettings = {
  ".read": true,
  ".write": shopAdmin,
  ".validate": "newData.hasChildren(['catalogEnabled','maintenanceMode']) && newData.child('catalogEnabled').isBoolean() && newData.child('maintenanceMode').isBoolean()",
  catalogEnabled: {".validate": "newData.isBoolean()"},
  maintenanceMode: {".validate": "newData.isBoolean()"},
  "$other": {".validate": "false"},
};
const shopProductFields = ["name", "summary", "description", "priceCents",
  "currency", "stock", "active", "createdAt", "updatedAt"];
const shopProductOptionalFields = ["reorderPoint", "image", "video"];
const shopProducts = {
  ".read": `(${shopAdmin} || ${storefrontOpen})`,
  "$productId": {
    ".write": shopAdmin,
    ".validate": `$productId.matches(/^[A-Za-z0-9_-]{1,128}$/) && newData.hasChildren([${shopProductFields.map((field) => `'${field}'`).join(",")}]) && newData.child('name').isString() && newData.child('name').val().length > 0 && newData.child('name').val().length <= 80 && newData.child('summary').isString() && newData.child('summary').val().length > 0 && newData.child('summary').val().length <= 180 && newData.child('description').isString() && newData.child('description').val().length > 0 && newData.child('description').val().length <= 3000 && ${number("priceCents", 1, 100000000)} && (newData.child('currency').val() === 'SEK' || newData.child('currency').val() === 'EUR' || newData.child('currency').val() === 'USD' || newData.child('currency').val() === 'GBP') && ${number("stock", 0, 9999)} && (!newData.child('reorderPoint').exists() || ${number("reorderPoint", 0, 9999)}) && newData.child('active').isBoolean() && newData.child('createdAt').isNumber() && newData.child('createdAt').val() > 0 && newData.child('updatedAt').isNumber() && newData.child('updatedAt').val() > 0`,
    image: {".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 1024"},
    video: {".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 1024"},
    "$field": {".validate": [...shopProductFields, ...shopProductOptionalFields]
      .map((field) => `$field === '${field}'`).join(" || ")},
  },
};
const shopOrderImmutableFields = ["customerName", "customerEmail",
  "shippingAddress", "productId", "productName", "currency", "quantity", "unitPriceCents",
  "totalCents", "createdAt"].map((field) =>
  `newData.child('${field}').val() === data.child('${field}').val()`).join(" && ");
const shopProductForOrder =
  "root.child('robotShop').child('products').child(newData.child('productId').val())";
const shopOrderCustomerCreate = `auth != null && auth.uid === $uid && ${storefrontOpen} && !data.exists() && newData.exists() && auth.token.email === newData.child('customerEmail').val() && newData.child('status').val() === 'new' && newData.child('paymentStatus').val() === 'unpaid' && ${shopProductForOrder}.exists() && ${shopProductForOrder}.child('active').val() === true && ${shopProductForOrder}.child('name').val() === newData.child('productName').val() && ${shopProductForOrder}.child('currency').val() === newData.child('currency').val() && ${shopProductForOrder}.child('priceCents').val() === newData.child('unitPriceCents').val() && ${shopProductForOrder}.child('stock').val() >= newData.child('quantity').val()`;
const shopOrderAdminUpdate = `${shopAdmin} && data.exists() && newData.exists() && ${shopOrderImmutableFields}`;
const shopOrders = {
  ".read": shopAdmin,
  "$uid": {
    ".read": `auth != null && (auth.uid === $uid || ${shopAdmin})`,
    "$orderId": {
      ".write": `(${shopOrderCustomerCreate}) || (${shopOrderAdminUpdate})`,
      ".validate": `$orderId.matches(/^[A-Za-z0-9_-]{1,128}$/) && newData.hasChildren(['customerName','customerEmail','shippingAddress','productId','productName','currency','quantity','unitPriceCents','totalCents','status','paymentStatus','createdAt']) && newData.child('customerName').isString() && newData.child('customerName').val().length > 0 && newData.child('customerName').val().length <= 80 && newData.child('customerEmail').isString() && newData.child('customerEmail').val().length >= 3 && newData.child('customerEmail').val().length <= 254 && newData.child('shippingAddress').isString() && newData.child('shippingAddress').val().length > 0 && newData.child('shippingAddress').val().length <= 500 && newData.child('productId').isString() && newData.child('productName').isString() && newData.child('productName').val().length > 0 && newData.child('productName').val().length <= 80 && (newData.child('currency').val() === 'SEK' || newData.child('currency').val() === 'EUR' || newData.child('currency').val() === 'USD' || newData.child('currency').val() === 'GBP') && ${number("quantity", 1, 10)} && ${number("unitPriceCents", 1, 100000000)} && ${number("totalCents", 1, 1000000000)} && newData.child('totalCents').val() === newData.child('quantity').val() * newData.child('unitPriceCents').val() && (newData.child('status').val() === 'new' || newData.child('status').val() === 'processing' || newData.child('status').val() === 'shipped' || newData.child('status').val() === 'cancelled') && (newData.child('paymentStatus').val() === 'unpaid' || newData.child('paymentStatus').val() === 'paid' || newData.child('paymentStatus').val() === 'refunded') && newData.child('createdAt').isNumber() && newData.child('createdAt').val() > 0`,
      "$field": {".validate": ["customerName", "customerEmail", "shippingAddress",
        "productId", "productName", "currency", "quantity", "unitPriceCents", "totalCents",
        "status", "paymentStatus", "createdAt"].map((field) => `$field === '${field}'`).join(" || ")},
    },
  },
};
const profileAvatarOptions = {
  skinTone: ["light", "warm", "tan", "deep"],
  hairStyle: ["short", "long", "curly", "spiky", "bald"],
  hairColor: ["black", "brown", "blonde", "red", "blue"],
  eyeColor: ["brown", "blue", "green", "violet"],
  accessory: ["none", "glasses", "headphones", "bow"],
  background: ["sky", "mint", "sunset", "lavender", "lemon"],
};
const enumValidation = (field, values, child = true) => {
  const target = child ? `newData.child('${field}')` : "newData";
  return `${target}.isString() && (${values.map((value) =>
    `${target}.val() === '${value}'`).join(" || ")})`;
};
const profileAvatar = {
  ".validate": `newData.hasChildren([${Object.keys(profileAvatarOptions).map((field) => `'${field}'`).join(",")}]) && ${Object.entries(profileAvatarOptions)
    .map(([field, values]) => enumValidation(field, values)).join(" && ")}`,
  "$field": {".validate": Object.keys(profileAvatarOptions).map((field) => `$field === '${field}'`).join(" || ")},
};
for (const [field, values] of Object.entries(profileAvatarOptions))
  profileAvatar[field] = {".validate": enumValidation(field, values, false)};
const profile = {
  ".read": "auth != null && auth.uid === $uid",
  ".write": "auth != null && auth.uid === $uid && newData.exists()",
  ".validate": "newData.hasChildren(['screenName','avatar'])",
  "$field": {".validate": "$field === 'screenName' || $field === 'avatar'"},
  screenName: {".validate": "newData.isString() && newData.val().length > 0 && newData.val().length <= 32"},
  avatar: profileAvatar,
};
const rules = {rules: {
  ".read": false, ".write": false,
  publicStore: publicStoreRules,
  robotShop: {storeSettings, products: shopProducts, orders: shopOrders},
  users: {
    ".read": superUser,
    "$uid": {
      ".read": "auth != null && auth.uid === $uid",
      profile,
      directory: {
        ".write": "auth != null && auth.uid === $uid",
        ".validate": "newData.hasChildren(['email']) && newData.child('email').val() === auth.token.email",
        email: {".validate": "newData.isString() && newData.val() === auth.token.email"},
        "$other": {".validate": "false"},
      },
      webPresence: {
        ".read": `auth != null && (auth.uid === $uid || ${superUser})`,
        "$connectionId": {
          ".write": "auth != null && auth.uid === $uid",
          ".validate": "$connectionId.matches(/^[A-Za-z0-9_-]{1,128}$/) && newData.isNumber() && newData.val() > 0",
        },
      },
      superUser: {
        ".write": `${superUser} && $uid !== auth.uid`,
        ".validate": "newData.isBoolean()",
      },
      shopAdmin: {
        ".write": `${superUser} && $uid !== auth.uid`,
        ".validate": "newData.isBoolean()",
      },
      robotIds: {".read": "auth != null && auth.uid === $uid", "$robotId": {".write": canIndex}},
    },
  },
  invitationsByCode: {"$code": {
    ".read": "auth != null",
    ".write": codeWrite,
    ".validate": "newData.hasChildren(['robotId','role','createdAt','expiresAt','createdBy']) && newData.child('robotId').isString() && newData.child('role').isString() && (newData.child('role').val() === 'admin' || newData.child('role').val() === 'member') && newData.child('createdAt').isNumber() && newData.child('expiresAt').isNumber() && newData.child('expiresAt').val() > now && newData.child('createdBy').val() === auth.uid",
  }},
  robots: {".read": superUser, "$robotId": {
    ownerUid: {".read": `auth != null && (!data.exists() || ${read})`, ".write": `auth != null && !data.exists() && auth.token.firebase.sign_in_provider !== 'anonymous' && ${robot}.child('deviceUid').val() === $robotId && newData.val() === auth.uid`},
    deviceUid: {".read": read, ".write": `${device} && newData.val() === $robotId`},
    inviteCodes: {".read": admin, "$code": {
      ".write": admin,
      ".validate": "newData.hasChildren(['role','createdAt','expiresAt']) && (newData.child('role').val() === 'admin' || newData.child('role').val() === 'member') && newData.child('createdAt').isNumber() && newData.child('expiresAt').isNumber() && newData.child('expiresAt').val() > now",
    }},
    members: {".read": admin, "$uid": {".read": "auth != null && auth.uid === $uid", ".write": `${admin} && $uid !== auth.uid && $uid !== ${robot}.child('ownerUid').val() && data.exists()`, ".validate": "newData.child('email').val() === data.child('email').val() && (newData.child('role').val() === 'admin' || newData.child('role').val() === 'member')"}},
    config: {".read": read, ".write": `${device} && !data.exists()`,
      collectionsVersion: {".write": `${admin} && newData.val() === 1 && ${robot}.child('state').child('collectionsVersion').val() === 1`},
      settings: {".write": admin, ...settingsRules},
      playground: {buttons, dpadBindings: bindings, doubleTapBindings},
      actions: {".validate": uniqueItems(true), "$slot": action}, acts: {".validate": uniqueItems(false), "$slot": act},
    },
    configRevision: {".read": read, "$section": {
      ".write": allowed,
      ".validate": "$section.matches(/^(settings|actions|acts|playground)$/) && newData.isString() && newData.val().matches(/^[A-Za-z0-9_-]{1,32}$/)",
    }},
    firmware: {".read": read,
      channel: {".write": admin, ".validate": "newData.isString() && (newData.val() === 'release' || newData.val() === 'beta')"},
      "$field": {".validate": "$field === 'channel'"},
    },
    faceMeta: {".read": read, "$slot": {".write": `${faceWrite} && newData.exists()`, ".validate": faceMetaRule}},
    faceData: {".read": read, "$slot": {".write": `${faceWrite} && newData.exists()`, ".validate": faceDataRule,
      "$field": {".validate": "$field === 'revision' ? newData.isString() : ($field === 'layerMeta' ? (newData.isString() && newData.val().length <= 1200) : ($field.matches(/^layers([0-9]|1[0-9]|2[0-3])$/) ? (newData.isString() && newData.val().length <= 9000) : ($field.matches(/^frame([0-9]|1[0-9]|2[0-3])$/) && newData.isString() && newData.val().length > 0 && newData.val().length <= 1376 && newData.val().matches(/^[A-Za-z0-9+\\/=]+$/))))"},
    }},
    commands: {".read": read, "$id": {".write": commandWrite}},
    results: {".read": read, "$id": {".write": `${device} || (${allowed} && !newData.exists())`}},
    state: {".read": read, ".write": device},
  }},
}};
fs.writeFileSync(path.join(__dirname, "database.rules.json"), JSON.stringify(rules, null, 2) + "\n");
