// Hand-written snippet library: type the prefix, pick it from the list, press Tab
// to jump between the ${placeholders}. This is the "type less" autofill that works
// even without any AI provider.

export type Snippet = { prefix: string; label: string; body: string };

const py: Snippet[] = [
  { prefix: "def", label: "function", body: "def ${1:name}(${2:args}):\n    \"\"\"${3:What it does.}\"\"\"\n    ${0:pass}" },
  { prefix: "class", label: "class", body: "class ${1:Name}:\n    def __init__(self, ${2:value}):\n        self.${2:value} = ${2:value}\n\n    def __repr__(self):\n        return f\"${1:Name}({self.${2:value}!r})\"\n$0" },
  { prefix: "main", label: "if __name__ == '__main__'", body: "def main():\n    ${0:pass}\n\n\nif __name__ == \"__main__\":\n    main()" },
  { prefix: "for", label: "for loop", body: "for ${1:item} in ${2:items}:\n    ${0:print(${1:item})}" },
  { prefix: "fori", label: "for i in range", body: "for ${1:i} in range(${2:10}):\n    ${0:print(${1:i})}" },
  { prefix: "while", label: "while loop", body: "while ${1:condition}:\n    ${0:pass}" },
  { prefix: "try", label: "try / except", body: "try:\n    ${1:pass}\nexcept ${2:Exception} as e:\n    ${0:print(f\"Error: {e}\")}" },
  { prefix: "with", label: "open a file", body: "with open(\"${1:file.txt}\", \"${2:r}\", encoding=\"utf-8\") as f:\n    ${0:data = f.read()}" },
  { prefix: "lc", label: "list comprehension", body: "[${1:x} for ${1:x} in ${2:items} if ${3:condition}]" },
  { prefix: "input", label: "ask for a number", body: "${1:number} = int(input(\"${2:Enter a number: }\"))" },
  { prefix: "test", label: "pytest test", body: "def test_${1:name}():\n    assert ${2:actual} == ${0:expected}" },
  { prefix: "dataclass", label: "dataclass", body: "from dataclasses import dataclass\n\n\n@dataclass\nclass ${1:Item}:\n    ${2:name}: ${3:str}\n    ${0}" },
  { prefix: "flask", label: "Flask app", body: "from flask import Flask, jsonify\n\napp = Flask(__name__)\n\n\n@app.get(\"/\")\ndef index():\n    return jsonify(message=\"${1:Hello!}\")\n\n\nif __name__ == \"__main__\":\n    app.run(debug=True)" },
  { prefix: "fastapi", label: "FastAPI app", body: "from fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get(\"/\")\ndef index():\n    return {\"message\": \"${1:Hello!}\"}" },
  { prefix: "requests", label: "HTTP GET (requests)", body: "import requests\n\nresponse = requests.get(\"${1:https://api.example.com}\", timeout=10)\nresponse.raise_for_status()\ndata = response.json()\n$0" },
];

const js: Snippet[] = [
  { prefix: "fn", label: "function", body: "function ${1:name}(${2:params}) {\n  ${0}\n}" },
  { prefix: "af", label: "arrow function", body: "const ${1:name} = (${2:params}) => {\n  ${0}\n};" },
  { prefix: "log", label: "console.log", body: "console.log(${1:value});" },
  { prefix: "for", label: "for loop", body: "for (let ${1:i} = 0; ${1:i} < ${2:items}.length; ${1:i}++) {\n  ${0}\n}" },
  { prefix: "forof", label: "for…of", body: "for (const ${1:item} of ${2:items}) {\n  ${0}\n}" },
  { prefix: "if", label: "if", body: "if (${1:condition}) {\n  ${0}\n}" },
  { prefix: "ife", label: "if / else", body: "if (${1:condition}) {\n  ${2}\n} else {\n  ${0}\n}" },
  { prefix: "try", label: "try / catch", body: "try {\n  ${1}\n} catch (error) {\n  console.error(error);\n}" },
  { prefix: "fetch", label: "fetch JSON (async)", body: "async function ${1:load}() {\n  const res = await fetch(\"${2:https://api.example.com}\");\n  if (!res.ok) throw new Error(`HTTP ${res.status}`);\n  const data = await res.json();\n  ${0:return data;}\n}" },
  { prefix: "class", label: "class", body: "class ${1:Name} {\n  constructor(${2:value}) {\n    this.${2:value} = ${2:value};\n  }\n\n  ${0}\n}" },
  { prefix: "click", label: "click handler", body: "document.getElementById(\"${1:button}\").addEventListener(\"click\", () => {\n  ${0}\n});" },
  { prefix: "qs", label: "querySelector", body: "const ${1:el} = document.querySelector(\"${2:.selector}\");" },
  { prefix: "timeout", label: "setTimeout", body: "setTimeout(() => {\n  ${0}\n}, ${1:1000});" },
  { prefix: "express", label: "Express server", body: "const express = require(\"express\");\nconst app = express();\napp.use(express.json());\n\napp.get(\"/\", (req, res) => {\n  res.json({ message: \"${1:Hello!}\" });\n});\n\napp.listen(${2:3000}, () => console.log(\"Listening on ${2:3000}\"));" },
  { prefix: "rfc", label: "React component", body: "export default function ${1:Component}({ ${2:props} }) {\n  return (\n    <div>\n      ${0}\n    </div>\n  );\n}" },
  { prefix: "test", label: "node:test", body: "const test = require(\"node:test\");\nconst assert = require(\"node:assert\");\n\ntest(\"${1:works}\", () => {\n  assert.strictEqual(${2:actual}, ${0:expected});\n});" },
];

const ts: Snippet[] = [
  ...js,
  { prefix: "interface", label: "interface", body: "interface ${1:Name} {\n  ${2:id}: ${3:string};\n  ${0}\n}" },
  { prefix: "type", label: "type alias", body: "type ${1:Name} = {\n  ${0}\n};" },
];

const html: Snippet[] = [
  { prefix: "html5", label: "HTML5 page", body: "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n  <meta charset=\"UTF-8\" />\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />\n  <title>${1:My page}</title>\n  <link rel=\"stylesheet\" href=\"${2:style.css}\" />\n</head>\n<body>\n  ${0}\n  <script src=\"${3:script.js}\"></script>\n</body>\n</html>" },
  { prefix: "nav", label: "navbar", body: "<nav class=\"nav\">\n  <a href=\"#\" class=\"logo\">${1:Brand}</a>\n  <ul>\n    <li><a href=\"#\">Home</a></li>\n    <li><a href=\"#\">About</a></li>\n    <li><a href=\"#\">Contact</a></li>\n  </ul>\n</nav>" },
  { prefix: "form", label: "form", body: "<form id=\"${1:form}\">\n  <label for=\"${2:email}\">${3:Email}</label>\n  <input id=\"${2:email}\" name=\"${2:email}\" type=\"${4:email}\" required />\n  <button type=\"submit\">${5:Send}</button>\n</form>" },
  { prefix: "card", label: "card", body: "<div class=\"card\">\n  <h3>${1:Title}</h3>\n  <p>${2:Text}</p>\n</div>" },
];

const css: Snippet[] = [
  { prefix: "flexc", label: "flex center", body: "display: flex;\nalign-items: center;\njustify-content: center;" },
  { prefix: "grid", label: "responsive grid", body: "display: grid;\ngrid-template-columns: repeat(auto-fit, minmax(${1:220px}, 1fr));\ngap: ${2:16px};" },
  { prefix: "media", label: "media query", body: "@media (max-width: ${1:768px}) {\n  ${0}\n}" },
  { prefix: "reset", label: "CSS reset", body: "*, *::before, *::after { box-sizing: border-box; }\nbody { margin: 0; font-family: system-ui, sans-serif; }" },
];

const lua: Snippet[] = [
  { prefix: "function", label: "function", body: "local function ${1:name}(${2:args})\n  ${0}\nend" },
  { prefix: "for", label: "numeric for", body: "for ${1:i} = ${2:1}, ${3:10} do\n  ${0}\nend" },
  { prefix: "forp", label: "for … in ipairs", body: "for ${1:_}, ${2:value} in ipairs(${3:list}) do\n  ${0}\nend" },
  { prefix: "if", label: "if", body: "if ${1:condition} then\n  ${0}\nend" },
  { prefix: "while", label: "while", body: "while ${1:condition} do\n  ${0}\nend" },
];

const java: Snippet[] = [
  { prefix: "main", label: "main method", body: "public static void main(String[] args) {\n    ${0}\n}" },
  { prefix: "sout", label: "System.out.println", body: "System.out.println(${1});" },
  { prefix: "class", label: "class", body: "public class ${1:Main} {\n    ${0}\n}" },
  { prefix: "fori", label: "for loop", body: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    ${0}\n}" },
];

const cpp: Snippet[] = [
  { prefix: "main", label: "main program", body: "#include <iostream>\nusing namespace std;\n\nint main() {\n    ${0}\n    return 0;\n}" },
  { prefix: "cout", label: "cout", body: "cout << ${1} << endl;" },
  { prefix: "fori", label: "for loop", body: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    ${0}\n}" },
];

const csharp: Snippet[] = [
  { prefix: "cw", label: "Console.WriteLine", body: "Console.WriteLine(${1});" },
  { prefix: "class", label: "class", body: "public class ${1:Name}\n{\n    ${0}\n}" },
  { prefix: "prop", label: "property", body: "public ${1:string} ${2:Name} { get; set; }" },
];

const sql: Snippet[] = [
  { prefix: "sel", label: "SELECT", body: "SELECT ${1:*}\nFROM ${2:table}\nWHERE ${3:condition};" },
  { prefix: "create", label: "CREATE TABLE", body: "CREATE TABLE ${1:items} (\n  id INTEGER PRIMARY KEY,\n  ${2:name} TEXT NOT NULL\n);" },
  { prefix: "join", label: "JOIN", body: "SELECT ${1:a.*}\nFROM ${2:a}\nJOIN ${3:b} ON ${3:b}.${4:a_id} = ${2:a}.id;" },
];

const go: Snippet[] = [
  { prefix: "main", label: "main package", body: "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(\"${1:Hello}\")\n}" },
  { prefix: "func", label: "func", body: "func ${1:name}(${2}) ${3:error} {\n\t${0}\n}" },
  { prefix: "iferr", label: "if err != nil", body: "if err != nil {\n\treturn ${1:err}\n}" },
];

const rust: Snippet[] = [
  { prefix: "main", label: "main", body: "fn main() {\n    println!(\"${1:Hello}\");\n}" },
  { prefix: "fn", label: "fn", body: "fn ${1:name}(${2}) -> ${3:()} {\n    ${0}\n}" },
];

const php: Snippet[] = [{ prefix: "echo", label: "echo", body: "echo ${1:\"Hello\"};" }];
const ruby: Snippet[] = [{ prefix: "def", label: "method", body: "def ${1:name}\n  ${0}\nend" }];
const swift: Snippet[] = [{ prefix: "func", label: "func", body: "func ${1:name}(${2}) {\n    ${0}\n}" }];

export const SNIPPETS: Record<string, Snippet[]> = {
  python: py, javascript: js, typescript: ts, html, css, scss: css, lua, java, cpp, c: cpp, csharp, sql, go, rust, php, ruby, swift,
};
