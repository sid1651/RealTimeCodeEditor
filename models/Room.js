const mongoose = require('mongoose');

const collaboratorSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    name: {
      type: String,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
    },
    avatar: {
      type: String,
      trim: true,
    },
  },
  { _id: false }
);

const snapshotSchema = new mongoose.Schema(
  {
    snapshotId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    authorUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    authorName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    code: {
      javascript: { type: String, default: '' },
      html: { type: String, default: '' },
      css: { type: String, default: '' },
      react: { type: String, default: '' },
      reactCss: { type: String, default: '' },
      // JSON map of { path: content } for multi-file React projects.
      reactFiles: { type: String, default: '' },
      python: { type: String, default: '' },
      pythonInput: { type: String, default: '' },
      c: { type: String, default: '' },
      cInput: { type: String, default: '' },
      cpp: { type: String, default: '' },
      cppInput: { type: String, default: '' },
      // Python / C / C++ projects: JSON map of { path: content } and the file to run.
      projectFiles: { type: String, default: '' },
      projectEntry: { type: String, default: '' },
    },
  },
  {
    _id: false,
    timestamps: { createdAt: true, updatedAt: false },
  }
);

const communitySchema = new mongoose.Schema(
  {
    isPublished: {
      type: Boolean,
      default: false,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 280,
    },
    tags: {
      type: [String],
      default: [],
    },
    publishedAt: {
      type: Date,
      default: null,
    },
    viewCount: {
      type: Number,
      default: 0,
    },
    likedBy: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'User',
      default: [],
    },
    component: {
      isListed: {
        type: Boolean,
        default: false,
      },
      // Install code for `npx kodikos add <code>`, e.g. "dashboard/siddhu".
      // Given on first publish and kept after that. Unset until then.
      code: {
        type: String,
        trim: true,
        lowercase: true,
        maxlength: 100,
      },
      summary: {
        type: String,
        trim: true,
        default: '',
        maxlength: 240,
      },
      category: {
        type: String,
        trim: true,
        default: 'ui',
        maxlength: 40,
      },
      framework: {
        type: String,
        trim: true,
        default: 'react',
        maxlength: 40,
      },
      difficulty: {
        type: String,
        enum: ['starter', 'intermediate', 'advanced'],
        default: 'starter',
      },
      installCommand: {
        type: String,
        trim: true,
        default: '',
        maxlength: 200,
      },
      usageExample: {
        type: String,
        trim: true,
        default: '',
        maxlength: 1200,
      },
      features: {
        type: [String],
        default: [],
      },
      dependencies: {
        type: [String],
        default: [],
      },
      repositoryUrl: {
        type: String,
        trim: true,
        default: '',
        maxlength: 500,
      },
      demoUrl: {
        type: String,
        trim: true,
        default: '',
        maxlength: 500,
      },
      docsUrl: {
        type: String,
        trim: true,
        default: '',
        maxlength: 500,
      },
      publishedAt: {
        type: Date,
        default: null,
      },
      viewCount: {
        type: Number,
        default: 0,
      },
      likedBy: {
        type: [mongoose.Schema.Types.ObjectId],
        ref: 'User',
        default: [],
      },
    },
  },
  { _id: false }
);

const communityCommentSchema = new mongoose.Schema(
  {
    commentId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    authorName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    authorEmail: {
      type: String,
      trim: true,
      lowercase: true,
      default: '',
    },
    kind: {
      type: String,
      enum: ['comment', 'question'],
      default: 'comment',
    },
    body: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
  },
  {
    _id: false,
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// Interview mode. `interview` is what everyone in the room may see (the
// problem and the clock); `interviewPrivate` holds what only the interviewer
// (the room owner) sees, and is not loaded unless asked for.
const interviewSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    problemTitle: { type: String, trim: true, default: '', maxlength: 160 },
    problemStatement: { type: String, default: '', maxlength: 20000 },
    durationMinutes: { type: Number, default: 45, min: 1, max: 600 },
    startedAt: { type: Date, default: null },
    endsAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    // Interviews are one to one: the first person the interviewer admits
    // is the candidate, and nobody else can join.
    candidateUserId: { type: String, default: null },
  },
  { _id: false }
);

const interviewTestSchema = new mongoose.Schema(
  {
    testId: { type: String, required: true },
    name: { type: String, trim: true, default: '', maxlength: 80 },
    input: { type: String, default: '', maxlength: 20000 },
    expectedOutput: { type: String, default: '', maxlength: 20000 },
  },
  { _id: false }
);

const interviewPrivateSchema = new mongoose.Schema(
  {
    notes: { type: String, default: '', maxlength: 20000 },
    tests: { type: [interviewTestSchema], default: [] },
    lastRun: {
      type: {
        at: Date,
        results: [{
          _id: false,
          testId: String,
          name: String,
          passed: Boolean,
          status: String,
          output: String,
          expectedOutput: String,
          error: String,
          time: String,
        }],
      },
      default: null,
    },
    // How the code changed: one frame per save while the interview is live,
    // holding only the code fields that changed since the last frame.
    timeline: {
      type: [{ _id: false, at: Date, by: String, code: mongoose.Schema.Types.Mixed }],
      default: [],
    },
    // Each time the candidate left full screen while the clock ran.
    fullscreenExits: { type: [Date], default: [] },
    scorecard: {
      type: {
        ratings: [{ _id: false, area: String, score: Number }],
        notes: String,
        recommendation: String,
        savedAt: Date,
      },
      default: null,
    },
  },
  { _id: false }
);

const roomSchema = new mongoose.Schema(
  {
    roomId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    collaborators: {
      type: [collaboratorSchema],
      default: [],
    },
    // Browser ids (participantId) the room leader has let in, so they can
    // rejoin after a dropped connection or a server restart without being
    // admitted again. Capped; not returned by default.
    admittedParticipants: {
      type: [{ _id: false, participantId: String, at: Date }],
      default: [],
      select: false,
    },
    language: {
      type: String,
      enum: ['vanilla', 'react', 'python', 'c', 'cpp'],
      default: 'vanilla',
    },
    code: {
      javascript: { type: String, default: '' },
      html: { type: String, default: '' },
      css: { type: String, default: '' },
      react: { type: String, default: '' },
      reactCss: { type: String, default: '' },
      // JSON map of { path: content } for multi-file React projects.
      reactFiles: { type: String, default: '' },
      python: { type: String, default: '' },
      pythonInput: { type: String, default: '' },
      c: { type: String, default: '' },
      cInput: { type: String, default: '' },
      cpp: { type: String, default: '' },
      cppInput: { type: String, default: '' },
      // Python / C / C++ projects: JSON map of { path: content } and the file to run.
      projectFiles: { type: String, default: '' },
      projectEntry: { type: String, default: '' },
    },
    template: {
      type: String,
      default: 'blank',
      trim: true,
    },
    thumbnail: {
      type: String,
      default: '',
      trim: true,
    },
    isStarred: {
      type: Boolean,
      default: false,
    },
    privacy: {
      type: String,
      enum: ['private', 'shared'],
      default: 'private',
    },
    activeUsers: {
      type: Number,
      default: 0,
    },
    openCount: {
      type: Number,
      default: 0,
    },
    editCount: {
      type: Number,
      default: 0,
    },
    lastOpenedAt: {
      type: Date,
      default: Date.now,
    },
    snapshots: {
      type: [snapshotSchema],
      default: [],
    },
    community: {
      type: communitySchema,
      default: () => ({
        isPublished: false,
        description: '',
        tags: [],
        publishedAt: null,
        viewCount: 0,
        likedBy: [],
        component: {
          isListed: false,
          summary: '',
          category: 'ui',
          framework: 'react',
          difficulty: 'starter',
          installCommand: '',
          usageExample: '',
          features: [],
          dependencies: [],
          repositoryUrl: '',
          demoUrl: '',
          docsUrl: '',
          publishedAt: null,
          viewCount: 0,
          likedBy: [],
        },
      }),
    },
    communityComments: {
      type: [communityCommentSchema],
      default: [],
    },
    interview: {
      type: interviewSchema,
      default: undefined,
    },
    interviewPrivate: {
      type: interviewPrivateSchema,
      default: undefined,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

roomSchema.index(
  { 'community.component.code': 1 },
  { unique: true, partialFilterExpression: { 'community.component.code': { $type: 'string' } } }
);

module.exports = mongoose.model('Room', roomSchema);
