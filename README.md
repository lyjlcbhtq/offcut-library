# Offcut Library

A student print studio needs six pieces for a gallery opening. Can it keep a fresh A3 sheet on the shelf? Enter the dimensions of the paper already in the drawer and compare two cut plans for exactly the same order.

[Open the cutting table](https://lyjlcbhtq.github.io/offcut-library/) · [Play the guided example](https://lyjlcbhtq.github.io/offcut-library/?walkthrough=1)

[Watch the 2-minute narrated demonstration](https://youtu.be/w85_EpDnyXg)

![Offcut Library shows a six-piece gallery order and the three saved trims that can fill it.](media/offcut-library-cover.png)

## At the cutting table

1. Measure the usable rectangle on each trim in millimetres. Enter the width, height and number of copies. Enter how many fresh sheets are available.
2. Add the finished pieces you need. Disable quarter-turns when grain direction or artwork orientation matters. Changes recalculate both plans immediately.
3. Switch between **Offcuts first** and **Fresh only**. Select a sheet to see where each piece goes. Expand **Cut coordinates** for the origin and dimensions in millimetres. The remnant list gives the sizes left for the next job.

## A comparison you can reproduce

The gallery example requests four 105 × 148 mm display cards and two 92 × 135 mm labels. The three available trims measure 225 × 160, 240 × 155 and 235 × 150 mm.

| Same six pieces | Offcuts first | Fresh only |
| --- | ---: | ---: |
| Used trims | 3 | 0 |
| Fresh A3 sheets opened | 0 | 1 |
| Area of finished pieces | 87,000 mm² | 87,000 mm² |
| Unused area on paper opened for this job | 21,450 mm² | 37,740 mm² |

The difference in **new stock opened** is 124,740 mm², the area of one A3 sheet. The remaining rectangles still exist under both strategies. This is a geometric estimate for an example order. Actual studio savings depend on what people would otherwise use, paper condition and which remnants they keep. No field trial or emissions conversion underlies this figure.

## Model and limits

The planner sorts requested rectangles and places them using deterministic straight cuts. It considers both allowed orientations, respects stock counts and keeps the coordinates of all leftover rectangles. It can miss better packings. When either strategy cannot finish the order, the planner reports the missing pieces and withholds the avoided-area comparison.

Use the **Bookmark strips** example to test grain direction, and **Short on stock** to inspect an incomplete order. The model assumes flat, interchangeable rectangular paper, no bleed and zero blade width. Measure usable dimensions after excluding damaged edges, margins and preprinted regions.

## Run locally

Requires Python 3 for the local web server. Run from this directory and open `http://localhost:5173`.

```sh
python -m http.server 5173 --bind 127.0.0.1
```

The page has no runtime dependencies or remote API calls. Its calculation lives in `planner.mjs` and the interface in `app.mjs`. Run the geometry tests with Node.js 20 or later.

```sh
node --test planner.test.mjs
```

The tests cover area conservation, independent recursive checks of straight-cut feasibility, limited stock, rotation and incomplete comparisons.

The entrant set the requirements for this Green Shift Hacks submission. OpenAI Codex agents designed and implemented the planner and browser interface, created the example jobs, and wrote and ran the tests. The agents also wrote the documentation and recorded the narrated demo.
