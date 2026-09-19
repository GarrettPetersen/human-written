import twitterText from "twitter-text";

export type XCount = {
  weightedLength: number;
  remaining: number;
  valid: boolean;
};

export function countXText(text: string): XCount {
  const result = twitterText.parseTweet(text);
  return {
    weightedLength: result.weightedLength,
    remaining: 280 - result.weightedLength,
    valid: result.valid,
  };
}

export function allPostsValid(posts: string[]): boolean {
  return posts.every((post) => countXText(post).valid && post.trim().length > 0);
}
