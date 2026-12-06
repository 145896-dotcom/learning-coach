Option Explicit
' Learning Coach - Silent Portable Launcher (no hardcoded paths, space-safe, respects .env PORT)
Dim fso, shell, scriptDir, rootDir, portableNode, nodeCmd, serverScript, port, baseUrl, http, i

Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
portableNode = fso.BuildPath(rootDir, "runtime\node\node.exe")
serverScript = fso.BuildPath(rootDir, "src\server.mjs")

If fso.FileExists(portableNode) Then
  nodeCmd = """" & portableNode & """"
Else
  nodeCmd = "node"
End If

Function ReadPortFromEnv(dirPath)
  Dim envPath, ts, line, trimmed, eqPos, k, v
  ReadPortFromEnv = "5178"
  envPath = fso.BuildPath(dirPath, ".env")
  If Not fso.FileExists(envPath) Then Exit Function
  On Error Resume Next
  Set ts = fso.OpenTextFile(envPath, 1, False)
  Do Until ts.AtEndOfStream
    line = Trim(ts.ReadLine)
    If Len(line) > 0 And Left(line, 1) <> "#" Then
      eqPos = InStr(line, "=")
      If eqPos > 1 Then
        k = Trim(Left(line, eqPos - 1))
        v = Trim(Mid(line, eqPos + 1))
        If k = "PORT" And IsNumeric(v) Then
          ReadPortFromEnv = v
          Exit Do
        End If
      End If
    End If
  Loop
  ts.Close
  On Error GoTo 0
End Function

port = ReadPortFromEnv(rootDir)
baseUrl = "http://127.0.0.1:" & port

Function IsServerUp()
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 500, 500, 500, 500
  http.Open "GET", baseUrl & "/healthz", False
  http.Send
  If Err.Number = 0 And http.Status = 200 Then
    IsServerUp = True
  Else
    IsServerUp = False
  End If
  Err.Clear
  On Error GoTo 0
End Function

If Not IsServerUp() Then
  shell.CurrentDirectory = rootDir
  shell.Environment("PROCESS")("NODE_USE_ENV_PROXY") = "1"
  shell.Run nodeCmd & " """ & serverScript & """", 0, False
  For i = 1 To 30
    WScript.Sleep 300
    If IsServerUp() Then Exit For
  Next
End If

shell.Run baseUrl & "/", 1, False
