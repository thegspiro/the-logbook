# Online Knowledge Tests

Training officers create and publish tests in **Training Administration → Evaluations → Knowledge Tests**. Members take them in **Training → Knowledge Tests**. Use this guide to build a paper, pick a question type, take a test, or review an attempt. For scores from a paper exam, see [Recording a Knowledge Test](./02-training.md#recording-a-knowledge-test).

**Online or on paper: who records the score**

| How the member sat the test                                 | What the officer does                                                                                                                                                             |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Online, and the test is linked to the program's requirement | Nothing. The score records itself on the requirement once grading is final. Do not type it in as well: that uses up another attempt                                               |
| Online, but the test is not linked to the requirement       | Link it under **Settings → Counts toward requirements** before members start it. The links are fixed when an attempt starts, so linking a test later does not add earlier results |
| On paper, or in another system                              | Type the score on the member's progress. See [Recording a Knowledge Test](./02-training.md#recording-a-knowledge-test)                                                            |

## Build and publish a test

<!-- video: 16-training-07-knowledge-tests.mp4 -->
<!-- /video -->

<!-- video: 27-testing-01-make-knowledge-test.mp4 -->
<!-- /video -->

![The Tests list: each test with its status, how many questions and attempts it has, its passing score, the requirement it counts toward, and the Questions & results and Settings buttons](./images/02-257-knowledge-tests-list.png)

1. In **Tests**, select **New test**. Enter a name; optionally add instructions, a description, a passing score and a time limit. Choose **All or nothing** or **Partial credit** and decide whether members should see the correct answers after grading.
2. Add questions under **Questions & results**, link reusable banks under **Settings**, or do both. For a question, select the type, enter the prompt and answer key or rubric, and assign points. You can add an explanation and change its scoring mode instead of inheriting the test default.
3. Check the draw settings and links below, then **Publish**. A test needs an active, drawable paper. If the bank, quotas or draw size cannot make that paper, publication fails. To retire a test that has attempts, **Archive** it rather than deleting its results.

![The top of a test's settings: name, instructions, passing score, time limit, scoring mode and whether members see the correct answers](./images/02-258-knowledge-test-settings.png)

#### Keep members in the test

Each test has a **Leaving the test** setting, **Submit after leaving this many times**. It starts at 3: a member is warned the first and second time they leave, and the third time the test is submitted and graded with the answers they had given. Choose a whole number from 1 to 20. Clear the box to warn and record without ever submitting. A change applies to attempts started after it; an attempt keeps the number it started with.

These count as leaving:

- switching to another browser tab, app or window, or locking the phone
- leaving full screen, on a computer
- reloading or closing the page, or going to another page

Choosing a photo or file for an upload question does not count, as long as it takes less than five minutes. A lost connection does not count either.

Members cannot copy the questions, or paste into an answer, while a test is open.

> **What this cannot do.** A web page can notice that a member left, but no website can lock a phone or computer, see a second device, or stop someone taking a photo of the screen. For a test that must be closed-book, have an officer in the room. [Preventing Cheating on Knowledge Tests](./02-knowledge-test-cheating.md) lists what someone could try and what helps.

![The question editor open on a single choice question, with its options, the correct one marked, and its points](./images/02-259-knowledge-question-editor.png)

### Reusable banks, topics and test-specific questions

Use **Question Banks & Topics** to create shared banks and topic labels. Add common material (for instance, radio terminology used by several companies) to a bank and link that bank to each test that should draw from it. Put questions specific to one test in the test itself. Linking is not copying: bank edits affect future draws for linked tests, subject to the checks that protect published tests. They do not rewrite an already-started paper.

![Reusable question bank with a shared dispatch scenario](./images/02-156-knowledge-banks.png)

### Draw size, topic and type quotas

<!-- video: 27-testing-01-make-knowledge-test.mp4 -->
<!-- /video -->

In **Draw and shuffle**, a unit is one standalone question or one whole scenario. With no draw size or quotas, the test includes all active units. With a size but no quotas, it draws that many units. For a blueprint, use **Draw quotas**: set **Units to draw** and filter by bank, topic, question type, or a combination. A unit must meet all filters on a row, and it can only fill one quota slot. For example, draw one EMS-topic matching unit and one Apparatus-topic image-based unit, then set a draw size of three to get a third unit from the remaining pool. If the size is blank, the quotas alone determine the draw; a size smaller than the sum of the quotas does not reduce the quota draw.

A scenario can match a topic on the scenario or on one of its questions, and a type on one of its questions. The entire scenario comes with it, so a three-unit draw can have more than three questions. **Shuffle questions and choice options** varies unit and option order; it does not reorder the questions within a scenario, and True stays before False.

![Draw settings with an EMS matching quota and an Apparatus image-based quota](./images/02-157-knowledge-quotas.png)

### Scenario blocks and locked progression

Create a scenario on the test or in a bank, then assign questions in that same source to it and set their scenario positions. For example, start with a simulated dispatch report, then ask for the assigned staging location and the detail the crew should relay. The narrative and optional reference image apply to the whole block.

Without **Locked progression**, members can see the scenario questions and revise their answers before submitting. With it on, only the first unanswered question in that block is visible. Members select **Lock answer and continue** to save the answer, prevent edits to it and reveal the next question. A standalone question can also lock its answer without hiding other questions. In a locked upload question, the first successful upload locks the response; it cannot then be changed or supplemented.

![A drill scenario with locked progression and the Lock answer and continue button](./images/02-158-knowledge-scenario.png)

## Question types and scoring

For an automatically graded question, **All or nothing** awards its full points only when the entire answer is right. **Partial credit** applies the fraction described below for multipart questions; it makes no difference on single-target questions. For example, three correct matches out of four on a four-point question earn three points in partial mode, or zero in all-or-nothing mode. The final score is earned points divided by possible points, as a percentage; an ungraded rating does not enter either total.

The images below show the member’s controls on a demo test. The examples are authoring ideas, not clinical or operational protocols.

### Single choice

Ask which compartment holds the trauma bag on the department’s training engine. Mark one option correct. The member picks one; only the keyed option earns points.

![Member view of the single choice question](./images/02-160-knowledge-single-choice.png)

### Multiple choice

Ask members to select the portable radio and spare battery from a drill packing list. Mark both correct. All-or-nothing requires the exact set; partial credit subtracts incorrect picks before dividing by the number of correct options.

![Member view of the multiple choice question](./images/02-161-knowledge-multiple-choice.png)

### True/false

“The training incident report should use the incident number shown on the dispatch sheet.” Key **True**. The member picks True or False; only the correct pick earns points.

![Member view of the true/false question](./images/02-162-knowledge-true-false.png)

### Rating scale

Ask members to rate confidence in giving a radio handoff from 1 to 5. Leave it **ungraded**: it contributes no points and cannot raise or lower the percentage. For a scored exercise, ask members to translate a drill evaluator’s description to a level on a scale. Set one target (e.g., 4) or an inclusive range (e.g., 3–4); a response that meets the key gets full points.

![Member view of the rating scale question](./images/02-163-knowledge-rating-scale.png)

### Open-ended text

Ask for a two-sentence handoff from a simulated patient encounter. Set a length limit and give officers a rubric (e.g., includes the chief complaint, a relevant finding and the change observed during transport). A submitted response waits for an officer to award points; leaving it blank earns zero.

![Member view of the open-ended text question](./images/02-164-knowledge-open-ended.png)

### Short text

Ask for the abbreviation for **personal protective equipment**. In exact mode, key `PPE` and optionally the expanded phrase; the whole normalized response must equal one of the accepted answers. In **Contains an accepted keyword or phrase** mode, use a phrase like `training channel` for a short radio answer. Any one listed substring is enough: there is no separate keyword mode, whole-word matching or requirement to use all the phrases. Extra whitespace is normalized; case is ignored unless you enable case-sensitive matching. Turn on officer review when a substring alone is not enough to judge the answer.

![Member view of the short text question](./images/02-165-knowledge-short-text.png)

### Matching

Pair the portable radio, trauma bag and hydrant wrench with their training equipment compartments. A response list can include distractors. Partial credit is the proportion of correctly matched premises; all-or-nothing requires every pair.

![Member view of the matching question](./images/02-166-knowledge-matching.png)

### Ordering/sequencing

Ask members to order the steps in a station’s documentation exercise: open the drill record, enter the attendance, then save the record. Enter the key in order; the member gets a shuffled list. Partial credit is by exact position, not relative order.

![Member view of the ordering/sequencing question](./images/02-167-knowledge-ordering.png)

### Fill-in-the-blank

Write a sentence such as “On the drill sheet, use the ___ channel and meet at ___.” Select **Add blank** for each gap. Each blank gets its own placeholder, a generated name such as `{{blank_1a2b3c4d}}`; select **Insert** beside it to add it to the end of the question, then move it to the right place in the sentence. Each placeholder must appear in the question exactly once. Add accepted text for each blank (e.g., `Training`, `Bay 2`) and tick **Case sensitive** where case matters. Partial credit counts the proportion of blanks exactly matched after whitespace and case normalization.

![Member view of the fill-in-the-blank question](./images/02-168-knowledge-fill-in-blank.png)

### Numeric with tolerance

A training equipment checklist lists a 50 ft rope. Set the key to `50`, unit `ft` and absolute tolerance `1` to accept 49–51 ft. A percentage tolerance instead uses the magnitude of the target: 2% of 50 is also 1. The member enters a number; an answer within tolerance gets full points. An officer can be required to review it.

![Member view of the numeric with tolerance question](./images/02-169-knowledge-numeric.png)

### Image-based

Show a diagram of an engine’s training panel and ask which marked control is the intake. Supply the image URL and choose whether the member selects one or multiple options; choices can also have their own image URLs. It scores like single or multiple choice, not by where the member clicks on the diagram.

![Member view of the image-based question](./images/02-170-knowledge-image-based.png)

### Hotspot

Ask the member to click the intake on the same diagram. Define the target with a rectangle, circle or polygon on the reference image; add more targets if needed. All-or-nothing needs all regions hit and no stray clicks. Partial credit counts distinct regions hit minus stray clicks, divided by the number of target regions (minimum zero). An extra click inside the same region does not add credit.

![Member view of the hotspot question](./images/02-171-knowledge-hotspot.png)

### Categorization

Ask members to sort a trauma bag and spare dressings into **EMS** and a hydrant wrench into **Water supply**. Use one category per item. Partial credit counts the proportion of items in the right category.

![Member view of the categorization question](./images/02-172-knowledge-categorization.png)

### Options grid

Make rows for a portable radio, flashlight and clipboard and columns for **Cab**, **Side compartment** and **Station**. Ask where each lives on the demo department’s equipment checklist. The member chooses one column per row. Partial credit counts the proportion of right rows.

![Member view of the options grid question](./images/02-173-knowledge-options-grid.png)

### Calculated numeric

Ask: “A drill uses {{packs}} packs of {{items}} training dressings. How many dressings is that?” Draw whole numbers `packs` from 2–5 and `items` from 4–8, and enter the formula `packs * items`. The member sees numbers, not the formula. Every variable must appear in the question, and the question can use no other name. The Logbook calculates the key for those values (e.g., 3 × 6 = 18), accepting the configured tolerance or rounding to the requested decimal places. See [Retakes](#retakes) for when values are reused.

![Member view of the calculated numeric question](./images/02-174-knowledge-calculated-numeric.png)

### Image labeling

Mark two boxes on a training panel diagram and provide **Intake** and **Discharge** labels (plus distractors if useful). Unlike a hotspot, the member sees the zones and assigns a label to each. Partial credit counts the proportion of correctly labeled zones.

![Member view of the image labeling question](./images/02-175-knowledge-image-labeling.png)

### Inline dropdowns

Use **Add dropdown** for each choice inside a passage, e.g., “Log the drill under ___ and file the training sheet with ___.” As with blanks, each dropdown gets a generated placeholder; use **Insert** to add it to the question and place it once in the passage. Each dropdown has its own options and one **Correct dropdown option**. Partial credit counts the proportion of correct dropdowns.

![Member view of the inline dropdowns question](./images/02-176-knowledge-inline-dropdown.png)

### Highlight text

Ask members to find the staging instruction in a simulated dispatch message. In the passage, author `Engine 4 is responding. [[Stage in the east lot.]] The drill starts at 09:00.` Choose sentence selection (or word selection for individual words). Members see selectable text without the brackets. All-or-nothing needs the exact set; partial credit subtracts extra selected units from correct selections, then divides by the number of targets (minimum zero).

![Member view of the highlight text question](./images/02-177-knowledge-highlight-text.png)

### File/video upload

Ask for a photo of a completed training equipment checklist or a short video of a simulated radio handoff. Set the accepted kinds (image, video and/or PDF), a maximum of one to five files, and a rubric. Each file can be up to 50 MiB. Submitted evidence needs officer grading; no upload earns zero. Use simulated material, not patient identifiers or real incident records.

![Member view of the file/video upload question](./images/02-178-knowledge-file-upload.png)

## Requirements and training pipelines

<!-- video: 27-testing-05-test-day.mp4 -->
<!-- /video -->

In test settings, use **Counts toward requirements** to select up to 25 knowledge-test requirements across training programs. The test detail's **Test usage** shows linked requirements and pipelines, including pipelines that refer to the test through a milestone. A passed test can satisfy a milestone item that names it even if no requirement is linked.

![Counts toward requirements in a test's settings, with a program's written exam requirement ticked](./images/02-260-knowledge-linked-requirement.png)

An explicit **Passing score %** applies to the test result and to the linked requirements for that online attempt. If blank, the test result uses the first linked requirement that has a score, or 70% if none does. Each linked requirement then uses its own threshold if it has one, or the test result threshold otherwise. For example, if the first link requires 70% and another requires 80%, an online score of 75% can pass the test and meet the first but not the second. An officer-entered score still uses the requirement's own threshold.

Once grading is final, the score is recorded against eligible linked requirements for active program enrollments. A passing result counts on the department's date of submission and can complete a linked department requirement in My Training, the compliance matrix, reports and programs that link it. A failing or unfinished attempt can still show **In progress** there, even after the attempt allowance runs out. Check the officer's results list to tell whether the member failed or has not finished.

If the current month is excluded from compliance, **Compliance Settings → Thresholds → Training done in an excluded month** controls whether a pass submitted this month counts now or is held back until the month closes. The test result itself does not change.

The test grade stands even when the score is not recorded on a linked requirement (for example, there is no active enrollment, the requirement is already satisfied or the attempt allowance is exhausted). Members can see whether credit was recorded on the final result page.

## Take a test

<!-- video: 6-member-10-knowledge-tests.mp4 -->

> **Video:** [Online Knowledge Tests](https://www.youtube.com/watch?v=Um8gnwIFlrI)

<!-- /video -->

<!-- video: 27-testing-02-knowledge-test.mp4 -->
<!-- /video -->

1. Open **Training → Knowledge Tests** and choose **Start** (**Take again** for a retake). Read the rules, tick **I am ready to finish this test in one sitting**, and select **Start the test**. The questions, and any time limit, start only then. On a computer the test opens in full screen. Choosing **Continue** resumes the same open paper instead of drawing another. When you cannot start yet, the card says why: **Officer unlock needed**, **Retake cooldown** with the **Next eligible** time, or **Retake unavailable**. Questions, keys and the passing score are fixed when the attempt starts.
2. Answer the questions. Ordinary answers save as you go: wait for **Saved**. If you see **Confirm locked answers to save them**, use **Lock answer and continue** on those questions. If there is a time limit, the server grades what was saved when time expires.
3. Select **Submit answers** and confirm. If no response needs an officer, the score is available immediately. Otherwise the attempt reads **Awaiting officer review**; the score and requirement credit are pending.
4. Stay on the test until you submit it. The menus are hidden while it is open. If you leave, the questions are covered and a message says how many times you have left and what happens next; select **Return to the test** to go on. The clock keeps running while you are away. On most tests, the third time you leave submits the test as it stands.
5. Return to the test card to open the result. If the test was set to **Show correct answers after grading**, the final result can show the key and explanations. Members are not given the keys during an attempt.

![A member's graded result: Passed with the percentage, the points earned out of those possible, the passing score, and whether it was recorded on a training requirement](./images/02-261-knowledge-result.png)

On a phone the paper is one column, and **Submit answers** stays at the bottom of the screen with the saving status beside it.

![Taking a knowledge test on a phone: the first questions in one column, with Submit answers at the bottom of the screen](./images/02-262-knowledge-test-phone.png)

![Knowledge Tests as a member: Hose Loads and Deployment Quiz reading Retake cooldown with its Next eligible time, and Pump Operations Written Review reading Officer unlock needed, each under a Not passed result](./images/02-254-knowledge-test-retake-states.png)

## Grade an attempt

<!-- video: 8bx-awaiting-review-vertical.mp4 -->

> **Short:** [Your Written Test Is Waiting on an Officer](https://www.youtube.com/shorts/Y4SQobZHdw8)

<!-- /video -->

<!-- video: 27-testing-02-knowledge-test.mp4 -->
<!-- /video -->

Open **Training Administration → Evaluations → Knowledge Tests → Grading Queue**. It lists the attempts awaiting review, oldest first; pick a test under **Filter by test** to see every attempt on it instead. Select **Review attempt** on the member's row. Submitted open-ended responses and evidence need an officer’s grade; short text, fill-in-the-blank and numeric questions can also be configured to hold an answer for review instead of finalizing its automatic grade.

![The Grading Queue filtered to Engine 4 Training and EMS Review: a Pending review attempt with Review attempt, and a graded attempt with Review attempt and Unlock retake](./images/02-255-knowledge-grading-queue.png)

Each attempt shows how many times the member left the test and for how long, and whether leaving is what submitted it. The same record is in the **Left the test** column under **Questions & results**. A phone call or an alarm also counts as leaving, so ask the member before treating it as misconduct; an officer can unlock a retake.

Read the rubric, inspect the answer or evidence, select **Enter grade**, enter points up to the question’s maximum, and add feedback as needed. To change a question the system graded, select **Override automatic grade** and explain why. Officers cannot grade their own attempts: the dialog reads “You cannot grade your own attempt.” **Save draft** keeps your work and leaves the attempt pending. **Finalize attempt** confirms the grade once every pending answer has a score; the final percentage, result and eligible requirement credit then become available.

When an officer overrides an automatic grade, the officer review shows the **Original automatic grade** alongside the officer’s points, even after reopening the attempt.

A finalized attempt can be regraded with **Save regrade** only while it has not passed and its score has not been recorded on a requirement. Otherwise the dialog reads “Passed or credited attempts cannot be regraded here.”; correct a recorded score on the requirement instead.

![Officer review of a submitted simulated handoff with a rubric and grading controls](./images/02-159-knowledge-review.png)

## Retakes

<!-- video: 8hh-retake-unlock-vertical.mp4 -->
<!-- /video -->

- **Draw a fresh paper on each retake** draws from the current test and banks, including fresh calculated values. With it off, a retake reuses the previous paper and its values, but not the member’s answers.
- A **Cooldown in hours** delays the next start after submission. **Require an officer unlock for retakes** makes an unlock necessary after the first attempt. In the **Grading Queue**, select a test to see its history, then use **Unlock retake** on a graded attempt. The one-use unlock bypasses the cooldown and the unlock requirement when needed; it does not bypass pending review or a requirement’s attempt limit. Unlocks not used yet are listed under **Unlocked retakes not used yet** on the test’s **Questions & results** page, where **Withdraw** takes one back.

![The Unlock retake dialog naming the member and the test, with an optional note and Confirm unlock](./images/02-263-knowledge-unlock-retake.png)

- A pending attempt blocks a retake until it is graded. An open, unexpired attempt can be resumed; resuming does not spend an extra attempt.
- A linked requirement's maximum is separate from the test's retake settings. Officer-entered scores and online attempts both count, including open attempts on published tests and attempts awaiting review. Satisfied requirements are no longer capped. If only some links have exhausted their caps, the member can still start, but the new attempt does not count toward those capped links. If every link is capped, the member cannot start a new attempt.
