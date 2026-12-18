// Windows Script Host runs only this user's local web console. No shell or browser.
var fs = new ActiveXObject('Scripting.FileSystemObject');
var shell = new ActiveXObject('WScript.Shell');
var root = fs.GetParentFolderName(WScript.ScriptFullName);
var node = WScript.Arguments(0);
var cmd = '"' + node + '" "' + root + '\\server.mjs" --serve';
shell.CurrentDirectory = root;
var delay = 5000;
for (;;) {
  var start = new Date().getTime();
  if (!fs.FileExists(node) || !fs.FileExists(root + '\\server.mjs')) WScript.Quit(1);
  shell.Run(cmd, 0, true);
  if (new Date().getTime() - start > 60000) delay = 5000;
  WScript.Sleep(delay);
  delay = Math.min(60000, delay * 2);
}
