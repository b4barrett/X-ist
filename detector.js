/**
 * X Feed Filter — Detection Engine
 * Scores posts 0-100 (0 = genuine, 100 = pure garbage).
 */
const XFilterDetector = (() => {
  const AI_PHRASES = [
    "delve into", "delve deeper", "it's worth noting", "it's important to note",
    "in today's rapidly", "in today's fast-paced", "in this day and age",
    "the landscape of", "navigate the", "navigating the",
    "let that sink in", "read that again", "i'll say it again",
    "here's the thing", "here's what nobody tells you",
    "unpopular opinion but", "hot take:",
    "a thread", "thread", "mega thread",
    "this is huge", "this changes everything",
    "i've been thinking a lot about", "let me explain",
    "most people don't realize", "most people won't tell you",
    "the truth about", "the real reason",
    "game changer", "game-changer", "paradigm shift",
    "leverage this", "utilize this", "harness the power",
    "unlock your", "unlock the", "unleash your",
    "deep dive", "comprehensive guide", "ultimate guide",
    "furthermore", "moreover", "additionally", "in conclusion",
    "it cannot be overstated", "cannot be understated",
    "at the end of the day", "when all is said and done",
    "think about it", "let me break it down",
    "this is why", "here's why", "here is why",
    "not enough people are talking about",
    "the secret to", "the key to success",
    "mind-blowing", "mind blowing", "jaw-dropping",
    "groundbreaking", "revolutionary", "transformative",
    "robust", "synergy", "ecosystem", "holistic approach",
    "cutting-edge", "state-of-the-art", "next-level",
    "foster a", "foster an", "fostering",
    "realm of", "pertaining to", "with respect to",
    "multifaceted", "nuanced take", "nuanced perspective",
    "embark on", "embarking on", "embark upon",
    "tapestry of", "rich tapestry",
    "resonate with", "resonates with",
    "facilitate", "facilitating",
    "in the realm of", "in the sphere of",
    "a testament to", "ever-evolving", "ever-changing",
    "here's what happened", "here's what you need to know",
    "let's break this down", "let me break this down",
    "to put it simply", "in simple terms",
    "the bottom line is", "one thing is clear",
    "whether you're", "if you want to",
    "without further ado", "here are",
    "worth repeating", "read this carefully"
  ];

  const AI_TEMPLATE_PATTERNS = [
    { pattern: /\b(?:here(?:'s| is)\s+(?:what|why|how)|let(?:'s| us)\s+break\s+(?:this|it)\s+down)\b/i, weight: 10, name: "explainer_template" },
    { pattern: /\b(?:to put it simply|in simple terms|the bottom line is|one thing is clear)\b/i, weight: 8, name: "summary_template" },
    { pattern: /\b(?:whether you're|if you want to|if you're looking to)\b/i, weight: 7, name: "generic_second_person_template" },
    { pattern: /\b(?:without further ado|here are \d+|step-by-step)\b/i, weight: 6, name: "guide_template" }
  ];

  const AI_STYLE_TERMS = [
    "strategic", "optimize", "streamline", "maximize",
    "enhance", "actionable", "framework", "roadmap",
    "scalable", "high-level", "seamless", "best practices",
    "value proposition", "execution", "alignment", "objectives",
    "stakeholders", "outcomes", "iterate", "methodology"
  ];

  const CLICKBAIT_PATTERNS = [
    { pattern: /\b(?:you won't believe|nobody is talking about|this is insane|must read)\b/i, weight: 12, name: "hyperbolic_claim" },
    { pattern: /\b(?:breaking:|urgent:|massive update|huge news)\b/i, weight: 9, name: "breaking_style_hook" },
    { pattern: /\b(?:don't scroll|stop scrolling|read this before)\b/i, weight: 10, name: "hard_cta_hook" }
  ];

  const ENGAGEMENT_BAIT = [
    "like if you", "rt if you", "retweet if",
    "like and retweet", "like & retweet", "like + retweet",
    "share if you", "comment if you",
    "like this if", "retweet this if",
    "drop a", "drop your", "drop an emoji",
    "tag someone", "tag a friend", "tag your",
    "who else", "who agrees", "who relates",
    "raise your hand if", "raise your hand",
    "can i get a", "can we get a",
    "smash that like", "hit that like",
    "follow me for", "follow for more", "follow for daily",
    "don't forget to follow", "make sure to follow",
    "wrong answers only", "wrong answers please",
    "what's your unpopular opinion", "unpopular opinion thread",
    "name a", "name one", "name something",
    "what's your favorite", "what is your favorite",
    "fill in the blank", "finish this sentence",
    "tell me without telling me",
    "how old were you when",
    "am i the only one", "is it just me or",
    "say it louder for",
    "ratio this", "ratio me if",
    "this or that", "would you rather",
    "one word:", "describe yourself in",
    "your turn", "your thoughts?",
    "agree or disagree", "thoughts?", "thoughts",
    "do you agree?", "yes or no?",
    "wake up at", "morning routine",
    "i quit my 9-5", "quit my 9 to 5",
    "passive income", "side hustle",
    "millionaire mindset", "billionaire habits",
    "99% of people", "1% of people",
    "successful people", "wealthy people",
    "10x your", "100x your",
    "the grind never stops", "grind don't stop",
    "no days off", "hustle culture",
    "if you're not", "you're either",
    "i'm going to be honest", "can i be honest",
    "nobody talks about this but",
    "i lost everything", "i was broke",
    "from zero to", "from nothing to",
    "my story:", "storytime:",
    "this generation", "kids these days",
    "society is", "what's wrong with",
    "i can't believe people", "imagine thinking",
    "the worst take", "horrible take",
    "cry about it", "stay mad", "cope and seethe", "cope harder"
  ];

  const STRUCTURAL_PATTERNS = [
    { pattern: /^.{5,80}\n\n.{5,80}\n\n.{5,80}\n\n.{5,80}/m, weight: 15, name: "linkedin_style" },
    { pattern: /(?:[\u{1F300}-\u{1F9FF}][\s\S]*?){6,}/u, weight: 10, name: "emoji_spam" },
    { pattern: /(?:^|\n)\s*\d+[\.\)]\s+.+(?:\n\s*\d+[\.\)]\s+.+){3,}/m, weight: 8, name: "numbered_list" },
    { pattern: /(?:^|\n)\s*[→➡️▸►•·‣]\s+.+(?:\n\s*[→➡️▸►•·‣]\s+.+){3,}/m, weight: 8, name: "bullet_list" },
    { pattern: /[A-Z\s]{20,}/m, weight: 5, name: "caps_section" },
    { pattern: /\b\d+\/\d+\b/, weight: 3, name: "thread_numbering" },
    { pattern: /\n{3,}/m, weight: 5, name: "dramatic_breaks" },
    { pattern: /[👇⬇️↓]\s*$/, weight: 8, name: "cta_arrow" },
    { pattern: /(?:#\w+\s*){4,}/, weight: 10, name: "hashtag_spam" },
    { pattern: /^[\u{1F300}-\u{1F9FF}]/u, weight: 2, name: "starts_emoji" },
    { pattern: /[🔥💯🚀][\s\S]*[🔥💯🚀]/u, weight: 5, name: "hype_emojis" }
  ];

  const BOT_PATTERNS = [
    "check out my", "check my pinned", "link in bio",
    "dm me for", "dm for details", "send me a dm",
    "giveaway alert", "free giveaway", "airdrop",
    "claim your", "don't miss out", "limited time",
    "act now", "hurry up", "last chance",
    "believe in yourself", "you got this",
    "reminder:", "daily reminder:",
    "friendly reminder", "gentle reminder",
    "note to self", "mental health reminder",
    "you are enough", "you are worthy",
    "it's okay to", "it's ok to",
    "be kind to yourself", "take care of yourself",
    "sending love to everyone",
    "good morning everyone", "good morning twitter",
    "good morning x", "gm everyone"
  ];

  function normalizeForMatch(text) {
    return (text || "").toLowerCase().replace(/\s+/g, " ").trim();
  }

  function collectPhraseMatches(normalizedText, phrases) {
    const seen = new Set();
    const matches = [];

    for (const phrase of phrases) {
      const normalizedPhrase = phrase.toLowerCase().trim();
      if (!normalizedPhrase || seen.has(normalizedPhrase)) {
        continue;
      }
      if (normalizedText.includes(normalizedPhrase)) {
        seen.add(normalizedPhrase);
        matches.push(normalizedPhrase);
      }
    }

    return matches;
  }

  function safeSentenceSplit(text) {
    return text.split(/[.!?]+/).filter((segment) => segment.trim().length > 5);
  }

  function buildEmptyResult() {
    return {
      score: 0,
      category: "clean",
      signals: [],
      categoryHits: {
        ai: false,
        engagement: false,
        bot: false,
        structural: false,
        heuristic: false
      },
      counts: {
        ai: 0,
        engagement: 0,
        bot: 0,
        structural: 0,
        heuristic: 0
      },
      aiPhraseCount: 0,
      engagementCount: 0,
      botCount: 0
    };
  }

  function scorePost(text, metadata = {}) {
    if (!text || text.trim().length === 0) {
      return buildEmptyResult();
    }

    const lower = normalizeForMatch(text);
    const signals = [];
    let totalScore = 0;

    const aiMatches = collectPhraseMatches(lower, AI_PHRASES);
    const engagementMatches = collectPhraseMatches(lower, ENGAGEMENT_BAIT);
    const botMatches = collectPhraseMatches(lower, BOT_PATTERNS);

    const aiPhraseCount = aiMatches.length;
    let aiTemplateCount = 0;
    let engagementCount = engagementMatches.length;
    const botCount = botMatches.length;

    aiMatches.slice(0, 3).forEach((phrase) => {
      signals.push({ type: "ai", phrase, weight: 8 });
    });
    if (aiPhraseCount >= 1) totalScore += 8;
    if (aiPhraseCount >= 2) totalScore += 12;
    if (aiPhraseCount >= 3) totalScore += 15;
    if (aiPhraseCount >= 4) totalScore += 20;
    if (aiPhraseCount >= 5) totalScore += 25;

    for (const { pattern, weight, name } of AI_TEMPLATE_PATTERNS) {
      if (pattern.test(lower)) {
        aiTemplateCount += 1;
        totalScore += weight;
        signals.push({ type: "heuristic", name, weight });
      }
    }

    const aiStyleMatches = collectPhraseMatches(lower, AI_STYLE_TERMS);
    aiStyleMatches.slice(0, 2).forEach((phrase) => {
      signals.push({ type: "ai", phrase, weight: 4 });
    });
    if (aiStyleMatches.length >= 2) totalScore += 8;
    if (aiStyleMatches.length >= 4) totalScore += 10;

    engagementMatches.slice(0, 3).forEach((phrase) => {
      signals.push({ type: "engagement", phrase, weight: 12 });
    });
    if (engagementCount >= 1) totalScore += 15;
    if (engagementCount >= 2) totalScore += 20;
    if (engagementCount >= 3) totalScore += 25;

    for (const { pattern, weight, name } of CLICKBAIT_PATTERNS) {
      if (pattern.test(lower)) {
        engagementCount += 1;
        totalScore += weight;
        signals.push({ type: "engagement", phrase: name.replace(/_/g, " "), weight });
      }
    }

    const structuralHits = [];
    for (const { pattern, weight, name } of STRUCTURAL_PATTERNS) {
      if (pattern.test(text)) {
        totalScore += weight;
        structuralHits.push(name);
        signals.push({ type: "structural", name, weight });
      }
    }

    botMatches.slice(0, 2).forEach((phrase) => {
      signals.push({ type: "bot", phrase, weight: 10 });
    });
    if (botCount >= 1) totalScore += 10;
    if (botCount >= 2) totalScore += 15;
    if (botCount >= 3) totalScore += 20;

    const heuristicHits = [];
    const sentences = safeSentenceSplit(text);
    if (sentences.length >= 4) {
      const lengths = sentences.map((segment) => segment.trim().length);
      const avg = lengths.reduce((sum, value) => sum + value, 0) / lengths.length;
      const variance = lengths.reduce((sum, value) => sum + Math.pow(value - avg, 2), 0) / lengths.length;
      const cv = avg > 0 ? Math.sqrt(variance) / avg : 1;
      if (cv < 0.2 && avg > 30) {
        totalScore += 10;
        heuristicHits.push("uniform_sentences");
        signals.push({ type: "heuristic", name: "uniform_sentences", weight: 10 });
      }
    }

    const colonHeaders = (text.match(/\n[^:\n]{2,30}:/g) || []).length;
    if (colonHeaders >= 3) {
      totalScore += 8;
      heuristicHits.push("colon_headers");
      signals.push({ type: "heuristic", name: "colon_headers", weight: 8 });
    }

    const words = text.split(/\s+/).filter(Boolean).length;
    const buzzwordDensity = (aiPhraseCount + engagementCount + botCount) / Math.max(words, 1);
    if (buzzwordDensity > 0.02 && words > 50) {
      totalScore += 10;
      heuristicHits.push("high_buzzword_density");
      signals.push({ type: "heuristic", name: "high_buzzword_density", weight: 10 });
    }

    const normalizedSentences = sentences.map((segment) => normalizeForMatch(segment));
    if (normalizedSentences.length >= 4) {
      const uniqueSentenceCount = new Set(normalizedSentences).size;
      const uniquenessRatio = uniqueSentenceCount / normalizedSentences.length;
      if (uniquenessRatio < 0.75) {
        totalScore += 8;
        heuristicHits.push("repeated_sentence_templates");
        signals.push({ type: "heuristic", name: "repeated_sentence_templates", weight: 8 });
      }
    }

    const ctaWords = (lower.match(/\b(?:follow|retweet|reply|comment|share|bookmark|subscribe|dm)\b/g) || []).length;
    if (ctaWords >= 2) {
      totalScore += 8;
      heuristicHits.push("cta_word_cluster");
      signals.push({ type: "heuristic", name: "cta_word_cluster", weight: 8 });
    }

    const exclamationCount = (text.match(/!/g) || []).length;
    const questionCount = (text.match(/\?/g) || []).length;
    if (exclamationCount >= 3 && questionCount >= 1) {
      totalScore += 6;
      heuristicHits.push("hype_punctuation_combo");
      signals.push({ type: "heuristic", name: "hype_punctuation_combo", weight: 6 });
    }

    if (metadata.isReply && engagementCount > 0) {
      totalScore += 5;
    }

    const finalScore = Math.min(100, Math.max(0, totalScore));
    const category = finalScore >= 60 ? "slop" : finalScore >= 35 ? "suspicious" : finalScore >= 15 ? "mild" : "clean";

    const aiTotalCount = aiPhraseCount + aiTemplateCount + aiStyleMatches.length;

    const categoryHits = {
      ai: aiTotalCount > 0,
      engagement: engagementCount > 0,
      bot: botCount > 0,
      structural: structuralHits.length > 0,
      heuristic: heuristicHits.length > 0
    };

    const counts = {
      ai: aiTotalCount,
      engagement: engagementCount,
      bot: botCount,
      structural: structuralHits.length,
      heuristic: heuristicHits.length
    };

    return {
      score: finalScore,
      category,
      signals,
      categoryHits,
      counts,
      aiPhraseCount,
      aiTemplateCount,
      engagementCount,
      botCount
    };
  }

  return { scorePost };
})();

window.XFilterDetector = XFilterDetector;
