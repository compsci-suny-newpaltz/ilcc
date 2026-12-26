/* FAQ entries. `a` is JSX; the search box indexes q, tags and a's rendered text. */
import { Link } from 'react-router-dom';
import ps from '../../components/Page.module.css';

// eslint-disable-next-line react-refresh/only-export-components
const C = ({ children }) => <code className={ps.code}>{children}</code>;
const MAC_HELP = 'https://docs.lumu.io/portal/en/kb/articles/how-to-check-macos-processor';

export const FAQ = [
  {
    id: 'what-is-lcc', q: 'What is LCC?', tags: ['lcc', 'isa', 'registers', 'flags'],
    a: <>LCC is a small 16-bit teaching instruction set from the course textbook. It has 8 registers <C>r0</C>–<C>r7</C> (<C>r5</C> = <C>fp</C> frame pointer, <C>r6</C> = <C>sp</C> stack pointer, <C>r7</C> = <C>lr</C> link register) and four condition flags N, Z, C, V. <C>lcc</C> assembles and runs <C>.a</C> files; <C>ilcc</C> is the interactive debugger. See the <Link to="/docs">LCC reference</Link>.</>,
  },
  {
    id: 'install', q: 'How do I install the course software?', tags: ['setup', 'download', 'install'],
    a: <>Follow the <Link to="/setup">Setup page</Link>: pick the zip for your OS, unzip, run <C>./lcc a1test.a</C> and compare the output. Downloads require your SUNY New Paltz login.</>,
  },
  {
    id: 'mac-intel-or-arm', q: 'Is my Mac Intel or Apple Silicon?', tags: ['mac', 'm1', 'm2', 'arm', 'intel'],
    a: <>Apple menu → About This Mac. If “Chip” says Apple M1/M2/M3/M4 you need the Apple Silicon zip; if it says “Processor: Intel …” you need the Intel one. <a href={MAC_HELP} target="_blank" rel="noreferrer">Step-by-step guide</a>. Wrong zip → “Bad CPU type in executable”.</>,
  },
  {
    id: 'a1test-fails', q: 'a1test.a fails or prints something different', tags: ['a1test', 'verify', 'lst'],
    a: <>Compare against the <Link to="/setup#expected">expected output</Link>. If no <C>a1test.lst</C> appears, assembly failed — read the error printed above. If the program runs but output differs, you may have edited <C>a1test.a</C>; re-extract the zip. Still stuck? Ask your lab instructor.</>,
  },
  {
    id: 'permission-denied', q: '“Permission denied” when running lcc or ilcc', tags: ['chmod', 'mac', 'linux'],
    a: <>The zip lost the execute bit. Run <C>chmod +x lcc ilcc</C> in the unzipped folder.</>,
  },
  {
    id: 'developer-cannot-be-verified', q: '“cannot be opened because the developer cannot be verified” (macOS)', tags: ['gatekeeper', 'xattr', 'quarantine', 'mac'],
    a: <>Gatekeeper blocks unsigned downloads. Either run <C>xattr -d com.apple.quarantine lcc ilcc</C>, or open System Settings → Privacy &amp; Security and click <strong>Open Anyway</strong>.</>,
  },
  {
    id: 'windows-protected', q: '“Windows protected your PC”', tags: ['smartscreen', 'windows', 'defender'],
    a: <>Click <strong>More info → Run anyway</strong>. The exe isn't code-signed. If Defender quarantines <C>ilcc.exe</C>, add the folder as an exclusion in Windows Security.</>,
  },
  {
    id: 'browser-vs-local', q: 'Browser ILCC vs local install — which should I use?', tags: ['web', 'online', 'install'],
    a: <>The browser version needs no install and is great for quick experiments and sharing. It is its own implementation of the assembler and interpreter, written to behave like the course's <C>lcc</C>, and it is tested against every program in the textbook package. The local install is what labs use, so you need it too: if the two ever disagree, the local <C>lcc</C> is the one that counts, and Help → <strong>Report a bug</strong> tells us about the difference. See <Link to="/setup">Setup</Link>.</>,
  },
  {
    id: 'label-error', q: 'My program says “label” error / everything is treated as a label', tags: ['label', 'indent', 'syntax', 'column'],
    a: <>In LCC, anything starting in column 1 is a <em>label</em>. Instructions must be indented (at least one space or tab). So <C>mov r0, 5</C> at the left margin is read as a label named <C>mov</C>. Indent your instructions; put labels flush-left, optionally followed by <C>:</C>.</>,
  },
  {
    id: 'data-executed', q: 'My data got executed / weird output after halt', tags: ['data', 'word', 'string', 'halt', 'layout'],
    a: <>The interpreter starts at address 0 and runs straight through memory. If <C>.word</C>, <C>.string</C> or <C>.zero</C> come before your code, their bits get executed as instructions. Put all data <em>after</em> <C>halt</C> (or use <C>.start</C> to name the entry label).</>,
  },
  {
    id: 'stdin', q: 'How do input instructions (din, sin, ain) work?', tags: ['input', 'stdin', 'din', 'sin', 'ain', 'hin'],
    a: <><C>din</C>, <C>hin</C>, <C>ain</C> and <C>sin</C> pause the program until you type something. Locally, type in the terminal. In the browser, type in the terminal row at the bottom of the output panel and press Enter — your input is echoed just like a real terminal.</>,
  },
  {
    id: 'share', q: 'How do I share my code?', tags: ['share', 'url', 'link'],
    a: <>Click <strong>Share</strong> in the editor. It gives you a URL with the code embedded, so whoever opens it sees exactly your program — no account needed.</>,
  },
  {
    id: 'submit', q: 'How do I hand in a lab?', tags: ['submit', 'hand in', 'assignment', 'brightspace', 'autograder', 'grade'],
    a: <>On Brightspace, in the lab's assignment. This site has no hand-in button. If you wrote the program in the editor, save it first with <strong>Export all tabs</strong> (the download icon above the code): each tab is saved as a file with the tab's name. Then upload the files to Brightspace. Your score and comment come back in Brightspace as well.</>,
  },
  {
    id: 'autograder-how', q: 'How does the autograder look at my lab?', tags: ['autograder', 'grade', 'test', 'stdin', 'stdout', 'score'],
    a: <>Your TA uploads the class's Brightspace download. The site matches each of your files to a question by its name, assembles and runs every <C>.a</C>, <C>.bin</C> and <C>.hex</C> file, and shows the TA what each one printed, or the line where it failed to assemble. If the lab has an expected output, yours is compared with it, ignoring spaces at the ends of lines. The TA reads the result, decides the score and writes the comment, so questions about a grade go to your TA. Before you hand in, check that each program assembles and halts: run it with <C>lcc</C> or in the editor.</>,
  },
  {
    id: 'autograder-filenames', q: 'How should I name my files for Brightspace?', tags: ['brightspace', 'filename', 'submit', 'autograder', 'naming'],
    a: <>Hand in one file per question. Name a program after its problem, <C>c0401.a</C>, or put the question number in the name: <C>lab7q3.a</C>, <C>ch5p12.a</C>, <C>Q1.bin</C>. Any lab, chapter or homework prefix is fine. Programs in <C>.a</C>, <C>.bin</C> and <C>.hex</C> files are run. Every other file is kept for your TA to read. Written answers are found automatically in a <C>.txt</C> or <C>.docx</C> file when each one starts with its question number (<C>Q22</C> or <C>22)</C>); answers inside a PDF or a photo are found by your TA instead. If you hand in again, a newer file replaces the older one with the same name. Do not put two programs in one file. Where your lab sheet says something else, follow the lab sheet.</>,
  },
  {
    id: 'textbook-slides', q: 'Where are the textbook and slides?', tags: ['textbook', 'slides', 'pdf', 'materials'],
    a: <>Sign in, then see <Link to="/materials">Materials</Link> for slides and <Link to="/downloads">Downloads</Link> for the textbook PDF and the software zip.</>,
  },
  {
    id: 'tour', q: 'How do I restart the tour?', tags: ['tour', 'help', 'tutorial'],
    a: <>Open <Link to="/?tour=basics">/?tour=basics</Link>, or use Help → <strong>Take the tour</strong>. For the debugger walkthrough use <Link to="/?tour=debug">/?tour=debug</Link>.</>,
  },
  {
    id: 'shortcuts', q: 'Keyboard shortcuts', tags: ['keyboard', 'hotkeys', 'run', 'debug', 'step'],
    a: <><C>Ctrl/⌘+Enter</C> run · <C>F5</C> debug · <C>F10</C> step · <C>Esc</C> stop.</>,
  },
  {
    id: 'contact', q: 'Who do I contact for help?', tags: ['help', 'contact', 'bug', 'instructor'],
    a: <>Your lab instructor is the first stop for course and install questions. For problems with the website itself, use Help → <strong>Report a bug</strong>.</>,
  },
];
