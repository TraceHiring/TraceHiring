# Phone test: steps for the founder

About 40 minutes, once. You need your Android phone, its USB cable and this computer. No email is sent and nothing goes to the internet: the test runs on this computer, with an invented candidate. You can stop at any time.

**How to report:** after each step with a question (marked **?**), note the step number and "yes" or "no". Anything strange: the step number and a few words, or a photo of the screen. Send that in the chat at the end.

## A. Get ready

1. On this computer, start Docker Desktop. Wait until it says that it is running.
2. On the phone, turn on USB debugging (Settings, Developer options, USB debugging). You have done this before.
3. Connect the phone to this computer with the cable.
4. Unlock the phone. If it asks "Allow USB debugging?", press **Allow**.
5. On this computer, open a terminal in the project folder of `m3b/integration` and start this line:

```powershell
node scripts/e2e-local.mjs --phone
```

6. Wait about 5 minutes. A page "Trace" opens on the phone, and a moment later "Confirm it is you". Keep the terminal in sight: it shows the codes.

## B. From the link to the start

7. On the phone, press **Email me a code**.
8. The terminal shows "CODE FOR THE PHONE". Type that number on the phone and press **Continue**.
9. Press **Yes** at the question about your age.
10. Read the page "Before you start: exactly what is recorded".
11. **?** Is the text easy to read without zooming or moving it sideways?
12. **?** Until now, has the phone asked for the camera or the microphone? (It should not have.)
13. Tick "I have read this notice and agree" and press **Agree and continue**.
14. Press **Start the check**. When the phone asks for the camera and the microphone, choose **While using the app**, or **Allow this time**.
15. When it says "Say a few words now", speak for 5 seconds.
16. **?** Does it say that the microphone works? Press **Play it back**: do you hear yourself?
17. Press **Continue**.
18. Tick "I have read the rules" and press **Continue**.
19. Press **Turn on camera**, then **Take photo**, then **Use this photo**.
20. **?** Is everything outside the oval blurred in the photo?
21. Press **Start test**.

## C. Leaving the test and coming back

Stay on question 1. In each of these steps, look at one thing only: **does the test go on, or does it ask for a code?**

22. Pull the page down with your finger to load it again. **?** Does the test go on without a code? (It should.)
23. Press the phone's side button to switch the screen off. Wait 2 minutes. Switch it on, unlock it, and load the page again as in step 22. **?** Does the test go on without a code? (It should.)
24. Go to the home screen. Open the camera and three or four large apps, one after the other. After 3 minutes go back to Chrome. **?** Does the test go on without a code? (It should.)
25. Answer question 1 and press **Next question**. Then use the phone's **Back**. **?** Are you still in the test, without a code? (You should be.)
26. Pull out the cable. Leave the test open and wait 3 minutes. **?** Does the page say that your time is paused?
27. Connect the cable again and wait until the terminal says "The phone is connected again". **?** Does the test go on by itself, and is your answer still there?
28. Load the page again. **?** Does the test go on without a code? (It should.)
29. Close the Chrome tab with the test. Wait 3 minutes. In Chrome, open the menu, then "Recent tabs" or "History", and open the test again. **?** Does it now ask for the link? (It should. This protects a candidate on a shared phone.)
30. Tell the chat "step 29 done": it opens the invitation on the phone again. Ask for a new code, type it, tick the rules and press **Start test**. **?** Is your answer to question 1 still there?

## D. Speaking

31. Answer the questions until the first one that you answer by speaking. Type one or two sentences in the written question.
32. At the speaking question, press **I'm ready**. If the phone asks for the microphone, allow it. Speak for about 20 seconds.
33. Press **Stop and save**. **?** Does it say "Saved" within a few seconds?
34. Press **Next question**, then **I'm ready**, and speak.
35. After about 10 seconds, load the page again in the middle of speaking. If a question appears whether you want to leave, choose to leave.
36. **?** Does the phone ask for the microphone again at this moment? (It should not: it should ask only when you record.)
37. Wait half a minute. **?** What does the page say about this recording? A few words are enough. If it offers **Record again with a new question**, press it, record 10 seconds and press **Stop and save**.
38. Press **Submit test**, then **Yes, submit now**. **?** Do you see "Your test is submitted" and a reference that begins with TR?

## E. After the test

39. **?** Is there a red or green dot of the microphone or camera at the top of the phone's screen? (There should be none.)
40. Send your notes in the chat. The terminal ends by itself about 10 minutes after the submit; what it measured is in `e2e/test-results/m3b-phone.json`.

## The question you can answer after this test

After how long does a closed test page ask for the link and a new code: **1 minute** (as now) or **2 minutes**? With 1 minute, somebody who loads the page again during a short network problem may lose one of three "comebacks". With 2 minutes, the next person on a shared phone has one minute more to open the test that was just closed. Recommendation: 2 minutes, if steps 22 to 28 went on without a code.

---

## For Claude, not for the founder

- Not tried yet with a phone (none was connected on the night of 2026-12-23). The run is checked by type check, lint and the unit tests of `scripts/e2e-local.mjs`; its test publishing is the one of `m3b-voice-upload.spec.ts`.
- `--phone` resets the shared local database and needs about 3 GB of free memory: no other chat may use the stack meanwhile.
- Records: DC-M3b-3 (Chrome and Android version, the list of recording types, type, size and first sound of each recording) and DC-M3b-8 (codes, cable and session events with their times). Copy the result into spec §10 with the founder's answers, then fix `SEEN_LIMIT_MS`.
- iOS is not covered (no device): the cases that a browser cannot tell apart are named in DC-M3b-8.
