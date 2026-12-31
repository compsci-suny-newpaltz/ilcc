# Grading a lab with the autograder

For TAs and instructors. The autograder is at `/autograder` and needs a staff role: faculty
have one automatically, and an admin adds TAs under the account menu → **Staff**.

## What it does

You upload the class's Brightspace download for a lab. The site reads who handed in what and
when, assembles and runs every program, and drafts a score and a comment for each student by
the lab policy. It lists the cases it will not decide for you. You make those calls, confirm
the grades, and export them.

It does not replace reading the work. A wrong program costs no points, so the site only notes
what it saw; whether an answer is thoughtful, copied, or about the wrong thing is still yours
to judge. And nothing is sent to students from here: grades reach them when they are entered
in Brightspace.

## The policy it applies

| Rule | What the site does |
|---|---|
| An attempt is full credit | A question the student attempted costs nothing, right or wrong. What was wrong goes into the comment as a note. |
| A question not attempted | −2 each. Wrong problem, the same program handed in for two questions, and an empty file all count as not attempted. |
| Late | −2 for each **full** day (24 hours) after the lab's due date and time, which is normally 11:59 PM. Less than 24 hours late is not late. |
| Nothing handed in | 0, with the comment "No submission was received for Lab N, so the score is 0/15. If this is a mistake or you have an extension, let me know." |
| Late with an exception | No penalty, and the comment ends "Late submission excused per our emails." An excused student who has handed in nothing has no grade yet instead of a 0. |
| Floor | A score never goes below 0. |
| Optional work | Never costs points. |

A lab is out of 15 with −2 and −2 unless you change the numbers on its form.

## Step by step

### 1. Create the lab

**Autograder → New assignment.** The page opens on the next lab of the term, already filled
in: title, chapter, points, one question per thing the Fall 2026 lab sheet asks for, the
answer to each, and the output each book program should print. Pick another lab, or a blank
form, under **Start from**. What you change here changes only this assignment.

The first time, the page says that the answers are not on the site yet. Open the private
answer key on GitHub, choose **Code → Download ZIP**, and upload that zip there. The answers
stay on the server for every later lab. To correct or add some, open **Answer key** in the
same place and upload a newer zip, or a zip with one lab's solutions: an answer to the same
question is replaced and the others stay. Labs you already created keep the answers they have.

Set the due date and time from the lab sheet, normally 11:59 PM. The time is read on the
course clock, named next to the field, whatever time zone your computer is in. Keep the title
the same as in Brightspace, because the grades export names its column after it. Leave **Lab
policy** selected.

**Open for submissions** only lists the lab, with its description and due date, on the
students' **My submissions** page. Students hand in on Brightspace either way, so it can stay
off.

The **term** (Fall 2026) is filled in from the due date. It decides which class list the lab
uses, so keep it the same for every lab of a semester.

### 2. Check the questions

One question for each thing the lab asks for. When this term's sheet differs from the filled-in
list, remove or add questions.

- **Add several at once** takes names separated by spaces: `c0401 c0402 c0403 q22`. A
  textbook program name becomes a question that looks for that name in the students' file
  names. `q22` becomes question 22. When the answer key has them, their answers are filled in.
- **Answer is**: *an LCC program* (it is run) or *written, or any other file* (it is looked
  up in the student's documents, and you read it).
- **File name contains**: only if the students' files will be named something the title does
  not say. Several fragments can be separated by commas. A fragment with an extension, such
  as `q1.c`, is only found in files of that type.
- **Question number**: a lab with problems from two chapters numbers them by chapter, so 204
  is problem 4 of chapter 2 and 304 is problem 4 of chapter 3.
- **Optional**: for bonus work.
- **Answer key** and **expected output** are optional. They are filled in from the site's
  answer key. For anything else, paste the key program and press **Run the key to fill in the
  expected output**. If the program reads input, type the input lines under **stdin** first.
  With an expected output the comment can say what a student's program printed instead.
  End-of-chapter problems have none, because students word their own prompts and messages.
  The key is shown to you next to each student's work, and the site tells you when a file is a
  near copy of it, comments and spacing included. It stays in the site's database and is
  never shown to students.

### 3. Get the download from Brightspace

In Brightspace: **Assignments**, the menu next to the lab, **View Submissions**. Show every
student on one page (the per-page menu under the table), tick the box that selects them all,
and press **Download**. Do not unzip or rename anything: the site needs the folder names and
the `index.html` inside for the hand-in times and the comments students typed.

### 4. Upload it

On the lab's page press **Upload zip**. You get a table with a row per student and a column
per question, each cell holding the file that will be used for that question. Change a cell
that is wrong. An empty cell is a question the student did not hand in a file for. Then press
**Import**.

Every program is run right after the import, which takes a few seconds for a class.

### 5. Read the result

Each student has a row: when they handed in, how many days late, a chip per question, the
drafted score, and a status.

| Chip | Meaning |
|---|---|
| green, shaded | attempted, and the output matches the expected output |
| green outline | attempted |
| amber | attempted, but it does not assemble, crashes, never halts or prints something else. A note in the comment, no points off. |
| solid amber with `?` | the site cannot tell. It counts as attempted until you decide. |
| red | not attempted: −2 |

Hover over a chip for the reason.

Click a row to open the student. On the left are their files and, for each question, what
the program printed. On the right are the cases to decide, the lateness, and the score and
comment.

### 6. Make your calls

**Needs your call** at the top lists every student with something only a person can decide.
The cases, and what to do with each:

| Case | What to do |
|---|---|
| A file is not matched to a question, and a question has no file | Open the file. If it answers the question, choose the question under **Map to**. |
| None of the files could be matched to a question | The same. This is usually one zip, photo or oddly named file holding everything. |
| Files were handed in, but none counts as an attempt | Look at what was handed in before the low score stands. |
| A file is for a problem the lab does not have (`c0404.a` where `c0403` was asked) | The question is counted as not attempted. Count it as attempted if you accept it. |
| The same program was handed in for two questions | The second one is counted as not attempted. |
| A file's number is not one of the lab's questions | The student may be numbering files their own way. Check that the other files are matched to the right questions. |
| A written answer may be in a file the site cannot read (PDF, photo) | Open the file and count each question as attempted or not. |
| No answer with the question's label was found in the student's documents | The same. |
| Resubmitted after the deadline | The late days are counted from the last hand-in. Set the days yourself if the first one should count. |
| No hand-in time is known | Lateness was not checked. Set the days if the work was late. |
| A file matches the answer key | Yours to judge. |
| A program has only one or two lines of code | Counted as attempted. Count it as not attempted if it is a stub. |
| Only a C file was handed in for a program question | Counted as not attempted. |
| The student left a comment in Brightspace | Read it. It is often a request for an extension. |

On the student's panel:

- **Count it as** attempted or not attempted, per question. The third button, **autograder**,
  hands the question back to the autograder.
- **Map to** moves a file to a question, or to none. The student is graded again.
- **Late submission excused** removes the late penalty. **Count as N days late** replaces the
  computed days.
- The score and the comment can be edited. What you type is kept when the lab is graded again,
  and **Back to the draft** returns to the autograder's version.

A call never runs a program again. It only settles the score and the comment again. The
arrow keys move to the previous and the next student, and Esc closes the panel.

### 7. Confirm

**Confirm the N that need no decision** confirms every student without an open case in one
click. The others you confirm from their panel once you have looked. A confirmed grade that
changes later, because a file was remapped or the lab was graded again with a different
result, goes back to unconfirmed.

### 8. Export, and enter the grades in Brightspace

Under **Export**:

- **Gradebook** is a spreadsheet (CSV) with one row per student: when they handed in, 0 or −2
  under each question, the days late, the late penalty, the total, the comment, whether it is
  confirmed, and how many cases are still open. Students who handed in nothing come last.
- **Brightspace grades** is a file in the format of Brightspace's **Grades → Enter Grades →
  Import**, with confirmed grades only or with drafts included. It carries scores only,
  because that import has no column for comments. Comments are pasted from the gradebook.

Check one thing before you rely on the Brightspace file. Brightspace matches students in an
import by their Org Defined ID or username. The file uses the number at the start of each
student's folder in the download. Whether that number is the Org Defined ID depends on how
the campus's Brightspace is set up, and it has not been confirmed for New Paltz. Compare one
student's folder number with their Org Defined ID in the Classlist. If they differ,
Brightspace will report unrecognized users, and the scores have to be entered from the
gradebook instead. The column is named after the lab's title, so the title must be the name
of the grade item, or tick the option to create new grade items during the import.

## How "attempted" is decided

For a **program** question, from the file matched to it:

| The file | Result |
|---|---|
| `.a` with at least one line of code | Attempted. It is assembled and run. |
| `.a` with only comments or nothing | Not attempted. |
| `.bin` or `.hex` with anything but comments in it | Attempted. It is run the way `lcc` runs such a file. |
| a `.bin` or `.hex` that is really an assembled binary | Attempted, with a note that it is not hand-written machine code. |
| an assembled `.e` or `.o` | Attempted, with a note that the source could not be checked. |
| LCC code in a `.txt` or another text file | Attempted, with a note about the file type. |
| a text file that is not LCC code, or a file the site cannot read | Cannot tell: your call. |
| only a C file | Not attempted, and listed for you. |
| no file | Not attempted. If another program's name covers several questions (`q1-3.a`), your call. |

For a **written** question: a file matched to it counts as an attempt unless it is empty.
Without one, the site looks in the student's other documents for the question's name or
number (`Q22`, `22)`, `22.`, `Question 22`, `#22`). It can read text files and `.docx`. It
cannot read PDF, `.doc`, `.rtf`, `.odt`, `.pages` or pictures. If a document cannot be read,
or none of the readable ones carries the label, it is your call. With no documents at all, the
question is not attempted.

When a program is run, the site notes the first thing that goes wrong: it does not assemble
(with the line), it stops with an error, it never halts, or its output differs from the
expected output. These notes go into the comment and never cost points.

## The comment

The draft follows the course's wording, in one paragraph of plain text:

- `Great work!` when nothing was taken off, followed by `One note: …` or `A few notes: …` when
  something was wrong.
- `Good work! -2: c0402 not submitted. -4: submitted 2 days after the Sep 30 deadline (Oct 3,
  12:15 AM).` Every deduction is written with its amount, late days included, followed by
  `Notes: …`.

The site checks that the amounts written in the comment add up to the points taken off, and
marks the student when an edited comment no longer does.

## How files are matched to questions

In this order:

1. A decision you made earlier about the same file, in the upload table or on a student's
   panel.
2. The question's own name in the file name: `c0401.a`, `lab5_c0401.a`, `C0401 (1).a`.
3. A question number in the file name: `lab7q3.a`, `ch5p12.a`, `Q1.bin`. Any lab, chapter or
   homework prefix is ignored. In a lab with problems from two chapters the chapter counts:
   `ch3_q4.a` and `3_4.a` are problem 4 of chapter 3. A bare `q4` can be either one, so
   machine code goes to the earlier chapter and a program to the later one: check those in the
   table.
4. Position in the list, but only when every program is there and none of the names says
   which question it answers. A skipped question can therefore never shift the files after
   it.

When a student hands in both `c0401.a` and `c0401.bin`, the `.a` is the one that is run.

A student who hands in twice has two folders in the download. They are merged: a newer file
replaces the older one with the same name, files that exist only in the first hand-in are
kept, and the hand-in time is that of the last one. The row shows `×2`.

Tell students to name each file after its program (`c0401.a`), or to put the question number
in the name.

## A newer download of the same lab

Upload it the same way. Students whose files, hand-in time and comment are unchanged keep
their results, their grade, their confirmation and your file mappings. Only new or changed
work is graded. A student who was on the class list with nothing handed in, and has now
handed in, gets a normal row.

**Re-grade all** runs every program again, for example after you changed an expected output.
Your calls are kept, and so is a confirmation unless the result changed.

## The class list

**Class list** on a lab's page shows the students of the lab's term. Everyone who appears in
any download you import for that term is added, so a student who skips a lab still gets a row
and a 0 for it. A student who has not handed in anything all term is not in any download: add
them by hand, one `ID, name` per line. Remove a student who dropped the course and their
empty row on that lab goes away.

Students with nothing handed in appear only after the lab's first import. Before that,
"missing" would mean the whole class.

## Grading by test cases instead

Under **How it is graded** an assignment can use **Test cases**: each question has cases with
an input and an expected output and a weight, and the score is the weight of the cases a
program passes. There is no late penalty, no drafted comment and no confirm step in this
mode. Assignments made before the lab policy existed are in this mode.

## What it cannot do

- Read answers inside a PDF or a picture. Those students are always listed for a call, and
  the file opens on their panel. Students often hand in written labs that way.
- Judge whether a written answer is right, or whether a program does what the question asks
  when no expected output was given.
- Check hand-linked modules or hand-decoded machine code for correctness. Such labs can be
  graded for attempts as written questions.
- Stand in for the real `lcc` in every case. The site has its own assembler, tested against
  every program of the textbook package, but a few things the real one accepts are rejected
  here (`.orig`, `brb`, `trap`, `#` constants). When a note says a program does not assemble
  and the student says it runs, try it with `lcc`.
- Run C programs.
- Send anything to students or to Brightspace by itself.

## Privacy

Student work and the answer key are uploaded into the site's own database on the campus server
and are visible to staff only. Keep Brightspace downloads and answers out of the git
repository and out of bug reports.

## Changing the list of labs

Which problems each lab asks for is in `server/src/courseLabs.json`, without answers. Change it
when a lab sheet changes for good. For each question: `number` and `title`, and where needed
`kind` (`written`), `patterns` (**File name contains**), `is_optional`, and `input` (the lines a
program reads when its key is run for the expected output). The answer is found by the title:
`c0401`, `Ch3 Q12`, `C practice 1`, or else by the lab and the question number
(`labs/lab12/q1.txt` in the answer key).
