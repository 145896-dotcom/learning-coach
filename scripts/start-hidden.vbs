Option Explicit
' Learning Coach - Silent Background Server Starter (for Windows Startup)
Dim fso, shell, scriptDir, rootDir, portableNode, nodeCmd, http

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
portableNode = fso.BuildPath(rootDir, "runtime\node\node.exe")

If fso.FileExists(portableNode) Then
  nodeCmd = """" & portableNode & """"
Else
  nodeCmd = "node"
End If

On Error Resume Next
Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
http.setTimeouts 500, 500, 500, 500
http.Open "GET", "http://127.0.0.1:5178/healthz", False
http.Send
If Err.Number = 0 And http.Status = 200 Then
  WScript.Quit 0
End If
Err.Clear
On Error GoTo 0

shell.CurrentDirectory = rootDir
shell.Run "cmd /c set NODE_USE_ENV_PROXY=1 && " & nodeCmd & " """ & fso.BuildPath(rootDir, "src\server.mjs") & """", 0, False
