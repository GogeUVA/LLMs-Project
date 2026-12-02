# Hoos Eating

A campus meal recommendation app for University of Virginia students, built for LLMs and Software Engineering. The app will use natural-language requests and validate AI recommendations against menu data.

## Tech stack

- Frontend: React, TypeScript, Vite
- Backend: Python, FastAPI

## Setup

```sh
git clone https://github.com/GogeUVA/LLMs-Project.git
cd LLMs-Project
python3.12 -m venv .venv
.venv/bin/python -m pip install -r backend/requirements.txt
cd frontend
npm ci
```

## Run locally

Start the backend from the repository root:

Set `GROQ_API_KEY` for meal recommendations and `USDA_API_KEY` for food search.
Configure Supabase for account access using [account setup](docs/accounts.md).

```sh
.venv/bin/python -m uvicorn app.main:app --app-dir backend --reload
```

Start the frontend in another terminal:

```sh
cd frontend
npm run dev
```

Open [localhost:5173](http://localhost:5173). API docs are at [localhost:8000/docs](http://localhost:8000/docs).

For sign-in and profile sync, see [account setup](docs/accounts.md).
Use **Nutrition** to search foods and track your daily food diary. See [diary details](docs/nutrition-diary.md).

Try “Find a vegetarian meal on Grounds” or “Find the highest-protein meal at The Halal Shack.”
Chat searches the imported menu, asks relevant follow-up questions, and checks
recommendations against your dietary needs and request. You can reopen recent
chats and log a recommended meal to your diary.

Groq interprets unfamiliar requests; PostgreSQL filters and ranks meals, and Python
calculates supported custom bowls. Nutrition comes from menu records rather than
model-generated values. Unverified nutrition and unknown meal-exchange eligibility
are labeled. See [menu operations](docs/menu-discovery/operations.md).

Greetings such as “Hi” ask what meal you’re looking for before recommending food.

## Meal selections

Students can select a recommendation only after it has been displayed as a
validated result. The Alpha interface records the meal ID, a browser-session
identifier, the selection timestamp, and whether the choice changed within the
same session. Repeated clicks on the same choice do not create duplicate
records. These records describe in-app selections, not purchases or consumed
meals.

Selection records currently remain in browser storage on that device. They are
not synchronized to a server and are removed if the relevant browser storage is
cleared.

## Alternative recommendations

A displayed recommendation includes a **Try another meal** action. The
alternative request keeps the original request and preferences, excludes meals
already rejected in that request, and runs the remaining candidates through the
same constraint checks. If no eligible alternative remains, the interface says
so without relaxing the student's constraints.

## Tests

Frontend:

```sh
cd frontend
npm test
```

Backend, from the repository root:

```sh
cd backend
../.venv/bin/python -m unittest discover -s tests -v
```

## Coverage

```sh
cd frontend
npm run test:coverage
```

From the repository root:

```sh
cd backend
../.venv/bin/python -m coverage run -m unittest discover -s tests -v
../.venv/bin/python -m coverage report
```

CI requires 100% application line coverage. See [coverage details](docs/test-coverage.md).

## Production build

```sh
cd frontend
npm run build
```

Build output is saved to `frontend/dist/`.

See [AGENTS.md](AGENTS.md) for development guidelines and [setup validation](docs/setup-validation.md) for additional checks.

## In-class Moat activity

Over time our product can learn students' preferences and the general trend of what recommendations satisfy goals (like acceptance rate), which could develop into a dataset that others can't replicate quickly. Preferences based on the type of student (athletes) or time (like during exam season) can also help develop the data. We can take in feedback from user preferences, basically. So that when new users join, even with little from that new user, we can generalize or utilize the data from previous users to inform recommendations to this new user. Future integration with actual UVA payment systems can maybe help create a gap. And if we eventually connect with the dining providers and they benefit from our product, they might share info that isn't public to us, like how popular certain menu items are and other private analytics that others won't have.
Having data can be valuable as well, like if we can gather data ourselves it can be at least a starting point for a moat.
Aside from speculative moat, what moat do we have currently? Probably the validator, we know exactly what sort of output should fit example inputs of users, the recommendation pipeline itself that guarantees satisfaction of user constraints rather than just a LLM wrapper. Dataset also, since while the menu may be publicly available, we can have a cleaned and optimized for reading for the LLM as a small data moat. Constraint solver instead of a searcher? We could also gather some data ourselves, like our personal data or meals, since it's better than not having data at all?
If we can actually back this up, this might be good? here: While the underlying language model is not proprietary, our defensibility comes from a domain-specific recommendation pipeline built around campus dining data. We combine retrieval from a structured dining knowledge base with validation layers that enforce nutritional, dietary, pricing, and location constraints before recommendations are returned. This allows us to reliably satisfy user requirements where a generic LLM often fails. We have also developed a private benchmark and validation framework that continuously measures recommendation quality and enables the system to improve as foundation models improve.

Moats aren't unique features, moats are what you know about this domain that no one else knows, your dataset, pipeline has a unique validation stage, access to clients, etc.

Validator:
- checking output format is not enough, confirming the LLM returned valid output isn't good enough
- symbolic checks like restraints: does the risky clause exist verbatim in uploaded PDF? are calculated values mathematically consistent
- differential checks against other LLMs: use a 
- human-in-the-loop UX: interface enables users to verify work in 5 seconds rather than reading the whole document
- adversarial & edge-case guardrails: what happens when a user uploads a crazy request, can our product stop the injection?
## what we can say about our validator:
human-in-the-loop UX: can point out the parts of the user input and how our recommendation fits their input so they can verify whether the meal fits as well, like if the user specifically asked for high protein we can put the protein on a more prominent display
adversarial & edge-case guardrails: will stop invalid requests like asking for 300 grams of protein or inputs that are too long
differential checks against other LLMs: we can use different API keys from different LLMs to cross-examine our product
symbolic checks like constraints: verifying using explicit rules and structured logic, like making sure whether a product has no nuts or has exactly less than 600 calories is in the meal data verbatim (basically checking the data too, not just the LLM output)

How good is your system?
need to have a fully automated end-to-end benchmark to showcase performance, compare against other approaches, detect regressions, compare against baseline just using a model with a good prompt, compare against at elast one competitor, precision vs. recall trade-offs (ex: in contract review, a false negative could be much worse than a false positive. For us, not catching an allergy is much worse than meeting the other requirements)

## What we actually need for presentation: Design benchmark of 25 cases with realistic full inputs, expected outputs, mechanism to compute metrics, automate it!
can generate it with AI
example input/output to use as benchmark: allergies, specific nutrition goals (building muscle, losing weight, etc.), edge cases (like really unrealistic input), checks with another LLM instead of groq, mechanism to compute metrics (display which tests were missed), automate the tests

1-10 how good is our product for testing (probably 5), will hand over laptops to test on Dec 1, will have a lot of people coming by for Dec 3
