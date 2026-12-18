// Windows Script Host. Start Node without keeping a console window open.
var fs = new ActiveXObject('Scripting.FileSystemObject');
var shell = new ActiveXObject('WScript.Shell');
var root = fs.GetParentFolderName(WScript.ScriptFullName);
var node = WScript.Arguments.length ? WScript.Arguments(0) : shell.ExpandEnvironmentStrings('%ProgramFiles%') + '\\nodejs\\node.exe';
shell.CurrentDirectory = root;
var cmd = '"' + node + '" "' + root + '\\server.mjs"';
try {
  if (shell.Run(cmd, 0, true) !== 0) throw Error('Failed to launch');
} catch (e) {
  shell.Popup('Autoloop \u542f\u52a8\u5931\u8d25\u3002\u8bf7\u68c0\u67e5 Node.js 24+ \u548c\u672c\u673a\u7aef\u53e3 3351\u3002\r\n' +
    '\u542f\u52a8\u65e5\u5fd7: ' + fs.GetParentFolderName(root) + '\\console-data\\startup.log', 0, 'Autoloop', 48);
}
