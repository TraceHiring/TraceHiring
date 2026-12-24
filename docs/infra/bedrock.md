# Claude on Amazon Bedrock: the founder's steps (F-M5-7, ABH-87)

Written 2026-12-24 by the M5 lead from the AWS pages linked at the end, all read that day. **Nothing here has been tried in your account.** Everything in M5 is built and tested without it.

**In short:** the slow step is not the quota, it is the **payment method**. Claude is sold on Bedrock through AWS Marketplace, and an Indian AWS account that pays by card is likely to be refused. Changing that needs a request to AWS and can take a week or longer. **So start with step 1.** The quota that AWS lists as normal is already enough for the beta.

Never send a key, a password or your account number in a chat. A screenshot of an error text is fine.

## Step 1. Payment: today, about 15 minutes, then waiting

**1a. See how the account pays.** Sign in at https://console.aws.amazon.com with the main (root) login. Click your account name at the top right → **Billing and Cost Management** (older name: Billing Dashboard) → **Payment Methods** or **Payment preferences**. Note two things: is the default payment a **card or UPI**, or **Pay by invoice**? Does it say that the account is with **AWS India** (an invoice from *Amazon Web Services India Private Limited*)?

- Not with AWS India, or already Pay by invoice: go to step 2.
- With AWS India and paying by card or UPI: do 1b.

**1b. Ask for Pay by invoice.** Only the root login can do this. **?** at the top right → **Support Center** → **Create case** → **Account and Billing Support**.
- Type: `Billing` · Category: `Update Billing Details`
- Subject: `AISPL Customer Requesting to Switch Default Payment Instrument to Pay By Invoice`
- Text: `I would like to switch my account to invoicing to procure on AWS Marketplace. I want to use Anthropic Claude models on Amazon Bedrock in ap-south-1.` Then add the lines AWS asks for: company name, contact name, phone, e-mail, address, city, state, zip, country.

| | |
| --- | --- |
| Cost | The request is free. Afterwards you pay AWS bills by bank transfer against an invoice |
| How long | AWS says a changed payment method can take **up to seven days** to work for new purchases. It names no time for answering the request; one customer reports 17 days without an answer |
| Can it be refused? | AWS publishes no rule about who gets it. Customers report that AWS asks for company papers, and that people without a registered company have a harder time. **If you have no company papers yet, tell me: this could then become the longest wait of the whole beta** |

*How sure is this?* AWS says itself that Indian accounts cannot use a card for Marketplace products with a contract, and that other Marketplace products need the card typed in for each payment. AWS's error page for Bedrock links to that same rule. I found no AWS page that says which of the two kinds Claude is. Several customers report the refusal `INVALID_PAYMENT_INSTRUMENT` for Claude. Step 3 shows it for certain, and costs less than one rupee.

## Step 2. Plan: 2 minutes, this is where money begins

Your account was opened on AWS's **Free plan**. AWS excludes "certain AWS Marketplace offers that can incur charges" from it and does not say whether Claude is one of them. The Free plan also ends after six months or when its credits are used up.

If step 3 is refused because of the plan: console start page → **Upgrade plan** → read → **Upgrade account**. The upgrade itself costs nothing, but from then on use is billed. **First set a limit that warns you:** Billing and Cost Management → **Budgets** → **Create budget** → monthly cost budget, 20 US dollars, your e-mail. A budget only warns; it does not stop anything.

## Step 3. Switch storing off, then one test call: 10 minutes

Do this in **CloudShell**: in the console choose the region **Asia Pacific (Mumbai) ap-south-1** at the top right, then click the small terminal icon **>_** in the top bar. It uses your login, so no key is needed. Paste one line at a time.

**3a. No prompt or answer is stored.** AWS has no button for it, only these commands. Two regions, because the India profile uses both:
```
aws bedrock put-account-data-retention --mode none --region ap-south-1
aws bedrock put-account-data-retention --mode none --region ap-south-2
aws bedrock get-account-data-retention --region ap-south-1
aws bedrock get-account-data-retention --region ap-south-2
```
The last two must answer `none`. If Hyderabad (ap-south-2) says that the region is not enabled: account name → **Account** → **AWS Regions** → Hyderabad → **Enable**, wait a few minutes, repeat.

**3b. Logging is off.** It is off unless somebody switched it on. These must answer with nothing, or with an empty result:
```
aws bedrock get-model-invocation-logging-configuration --region ap-south-1
aws bedrock get-model-invocation-logging-configuration --region ap-south-2
```

**3c. Claude stays in India.** Each list may name only `ap-south-1` and `ap-south-2`:
```
aws bedrock get-inference-profile --region ap-south-1 --inference-profile-identifier in.anthropic.claude-haiku-5-5 --query "models[].modelArn"
aws bedrock get-inference-profile --region ap-south-1 --inference-profile-identifier in.anthropic.claude-sonnet-5-6 --query "models[].modelArn"
```

**3d. The first call.** It makes AWS switch the two models on for the account; for these new models no form has to be filled in. The text is made up:
```
aws bedrock-runtime converse --region ap-south-1 --model-id in.anthropic.claude-haiku-5-5 --messages '[{"role":"user","content":[{"text":"Say hello."}]}]' --inference-config maxTokens=200
aws bedrock-runtime converse --region ap-south-1 --model-id in.anthropic.claude-sonnet-5-6 --messages '[{"role":"user","content":[{"text":"Say hello."}]}]' --inference-config maxTokens=200
```

| You see | It means |
| --- | --- |
| A greeting | It works. AWS says access usually comes at once. The first call can fail while AWS is still switching it on: wait 15 minutes, try again |
| `INVALID_PAYMENT_INSTRUMENT` | Step 1b is needed, or not through yet |
| A word about the Free plan or an upgrade | Step 2 |
| `AccessDeniedException` with other words, or `invalid choice` | Send me the text |

## Step 4. Quota: look first, ask only if it is too low

Quota = how much Claude may read and write for us in a minute. Console → search **Service Quotas** → **AWS services** → **Amazon Bedrock**, region Mumbai → search for each name and read the column **Applied account-level quota value**:

| Quota, exact name | AWS's normal value | Enough for the beta | For 2,000 people who finish together |
| --- | --- | --- | --- |
| `Cross-region model inference tokens per minute for Anthropic Claude Haiku 5.5` | 10,000,000 | 500,000 | 7,300,000 |
| `Cross-region model inference tokens per minute for Anthropic Claude Sonnet 5.6` | 6,000,000 | 500,000 | 6,600,000 |

*Enough for the beta* means: 100 people finish together with 6 written answers each; the grades are there after about 7 minutes. These are calculated numbers, not measured ones.

**Your account can have less than the normal value:** AWS says it depends on the age, use and payments of the account. Only if a value is below the column "Enough for the beta": click the quota → **Request increase at account-level** → enter the normal value → **Request**. Reason, if a case opens: `Grading of written answers in an assessment product for customers in India. About 100 people per test at first, 6 answers each, about 1,500 input and 400 output tokens per answer. Data stays in ap-south-1 and ap-south-2.`

| | |
| --- | --- |
| Cost | Free |
| How long | AWS gives no time; it says that larger requests take time to review |
| Can it be refused? | Yes. AWS puts customers first who already use up the quota they have, "Your request might be denied if you don't meet this condition". So do not ask now for the numbers of 2,000 people: ask when drives have grown towards them |

## Step 5. A key of its own for grading: only when I ask for it

It is needed for the first test from our staging system, not before. IAM → **Policies** → **Create policy** → **JSON** → the text below, with your account number in the four places → name `trace-bedrock-grading-staging`. Then **Users** → **Create user** → `trace-bedrock-staging`, no console access, attach only this policy → **Security credentials** → **Create access key**. The two values go straight into Cloudflare; the exact command comes from me on that day. Production gets another key at M8.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "CallClaudeThroughTheIndiaProfiles",
      "Effect": "Allow",
      "Action": "bedrock:InvokeModel",
      "Resource": [
        "arn:aws:bedrock:ap-south-1:ACCOUNT_NUMBER:inference-profile/in.anthropic.claude-haiku-5-5",
        "arn:aws:bedrock:ap-south-1:ACCOUNT_NUMBER:inference-profile/in.anthropic.claude-sonnet-5-6"
      ]
    },
    {
      "Sid": "TheModelsOnlyThroughThoseProfiles",
      "Effect": "Allow",
      "Action": "bedrock:InvokeModel",
      "Resource": [
        "arn:aws:bedrock:ap-south-1::foundation-model/anthropic.claude-haiku-5-5",
        "arn:aws:bedrock:ap-south-2::foundation-model/anthropic.claude-haiku-5-5",
        "arn:aws:bedrock:ap-south-1::foundation-model/anthropic.claude-sonnet-5-6",
        "arn:aws:bedrock:ap-south-2::foundation-model/anthropic.claude-sonnet-5-6"
      ],
      "Condition": {
        "StringEquals": {
          "bedrock:InferenceProfileArn": [
            "arn:aws:bedrock:ap-south-1:ACCOUNT_NUMBER:inference-profile/in.anthropic.claude-haiku-5-5",
            "arn:aws:bedrock:ap-south-1:ACCOUNT_NUMBER:inference-profile/in.anthropic.claude-sonnet-5-6"
          ]
        }
      }
    },
    {
      "Sid": "NobodySwitchesStoringOrLoggingOnWithThisKey",
      "Effect": "Deny",
      "Action": [
        "bedrock:PutAccountDataRetention",
        "bedrock:DeleteAccountDataRetention",
        "bedrock:PutModelInvocationLoggingConfiguration",
        "bedrock:DeleteModelInvocationLoggingConfiguration"
      ],
      "Resource": "*"
    }
  ]
}
```

## What it costs to use

AWS's own price table did not show me these two models, so these are Anthropic's list prices plus the 10 % that Anthropic names for regional use. **Compare them with the first AWS bill.** Tax comes on top. ₹90 for a dollar is my assumption.

| | Per million tokens read / written | Grading one answer once |
| --- | --- | --- |
| Haiku 5.5, first grade | $0.11 / $0.55 | $0.0004 |
| Sonnet 5.6, second and third grade | $2.20 / $11 | $0.008 |

- One person with 6 written answers, on average: **about ₹2.30** (the plan allows ₹3.20). It rests on a quarter of the people being near the cutoff, whose answers are graded three times; one such person costs about ₹8.50.
- 100 people: about ₹230. 2,000 people: about ₹4,600.
- Checking Claude against the 300 answers graded by people: about ₹650 for each run.

All four are calculated from 1,500 tokens read and 400 written for each answer. If Claude writes more while it thinks, they rise; the first real run measures it.

## What to send back

1. After step 1a: "card" or "invoice", and "AWS India" or not. After 1b: that the case is open, and whether you have company papers.
2. After step 3: what each of the lines answered, as text, without your account number.
3. After step 4: the two numbers.

## If Claude is not ready in time

Nothing is lost and nobody gets a zero: with real candidates, written answers then wait for a person as spoken ones do. **Your decision of 24 December (Claude grades written answers from day one) cannot be kept without steps 1 to 5 and the 300 answers graded by people.**

## Pages this rests on

Model access: https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html · storing: https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html · logging: https://docs.aws.amazon.com/bedrock/latest/userguide/model-invocation-logging.html · models: https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html, https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-sonnet-5-6.html · policy: https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-prereq.html · quota: https://docs.aws.amazon.com/bedrock/latest/userguide/quotas-runtime.html, https://docs.aws.amazon.com/general/latest/gr/bedrock.html, https://docs.aws.amazon.com/servicequotas/latest/userguide/request-quota-increase.html · cards in India: https://aws.amazon.com/blogs/awsmarketplace/restriction-on-credit-and-debit-card-purchases-for-aispl-customers-using-aws-marketplace (rule in force since March 2022), https://docs.aws.amazon.com/marketplace/latest/buyerguide/buyer-paying-for-products.html (seven days) · Bedrock errors: https://docs.aws.amazon.com/bedrock/latest/userguide/troubleshooting-api-error-codes.html · Free plan: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html · prices: https://platform.claude.com/docs/en/about-claude/pricing

Customers' reports, known to me only from search results, not read in full: https://repost.aws/questions/QUV76RylCPSO6GVNSYiMbjSA/aispl-account-pay-by-invoice-request-unassigned-for-17-days-all-bedrock-claude-gpt-models-blocked-by-invalid-payment-instrument, https://repost.aws/questions/QUFmvs3Dq1RmSj65E7CMriLw/invalid-payment-instrument-error-while-trying-to-access-bedrock-claude-models
