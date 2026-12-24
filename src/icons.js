// One icon set for the whole app: Phosphor, in its duotone weight (an outline
// with a soft tinted fill). Components import icons from here by the names
// they already used, so the set can change in one place.
//
// Props carried over from the previous set:
//   size, color, className, style, aria-*  → passed through
//   fill="currentColor"                    → solid ("fill" weight), e.g. a liked heart
//   strokeWidth                            → ignored
import React from 'react';
import * as P from '@phosphor-icons/react';

const DEFAULT_WEIGHT = 'duotone';

const wrap = (Glyph, fixedWeight) => {
  const Icon = React.forwardRef(({ fill, strokeWidth, weight, size = 18, ...rest }, ref) => {
    const solid = fill && fill !== 'none';
    return (
      <Glyph
        ref={ref}
        size={size}
        weight={solid ? 'fill' : weight || fixedWeight || DEFAULT_WEIGHT}
        aria-hidden={rest['aria-label'] ? undefined : true}
        {...rest}
      />
    );
  });
  Icon.displayName = `Icon(${Glyph.displayName || 'Phosphor'})`;
  return Icon;
};

export const ArrowLeft = wrap(P.ArrowLeft, 'bold');
export const ArrowRight = wrap(P.ArrowRight, 'bold');
export const Atom = wrap(P.Atom);
export const AudioLines = wrap(P.Waveform);
export const Bell = wrap(P.Bell);
export const Blocks = wrap(P.Cube);
export const Bot = wrap(P.Robot);
export const Braces = wrap(P.BracketsCurly);
export const Check = wrap(P.Check, 'bold');
export const ChevronDown = wrap(P.CaretDown, 'bold');
export const ChevronRight = wrap(P.CaretRight, 'bold');
export const ChevronUp = wrap(P.CaretUp, 'bold');
export const CircleDot = wrap(P.RadioButton);
export const Clock3 = wrap(P.Clock);
export const Code2 = wrap(P.Code, 'bold');
export const CodeXml = wrap(P.CodeSimple, 'bold');
export const Compass = wrap(P.Compass);
export const Copy = wrap(P.Copy);
export const Cpu = wrap(P.Cpu);
export const Crown = wrap(P.Crown);
export const ExternalLink = wrap(P.ArrowSquareOut);
export const Eye = wrap(P.Eye);
export const EyeOff = wrap(P.EyeSlash);
export const File = wrap(P.File);
export const FileCode2 = wrap(P.FileCode);
export const FileJson = wrap(P.BracketsCurly);
export const FilePlus = wrap(P.FilePlus);
export const FileText = wrap(P.FileText);
export const Folder = wrap(P.Folder);
export const FolderOpen = wrap(P.FolderOpen);
export const FolderPlus = wrap(P.FolderPlus);
export const FolderUp = wrap(P.FolderSimpleDashed);
export const GitMerge = wrap(P.GitMerge);
export const Globe = wrap(P.Globe);
export const Grid2x2 = wrap(P.SquaresFour);
export const Heart = wrap(P.Heart);
export const History = wrap(P.ClockCounterClockwise);
export const Image = wrap(P.Image);
export const KeyRound = wrap(P.Key);
export const LayoutTemplate = wrap(P.Browser);
export const Loader2 = wrap(P.CircleNotch, 'bold');
export const LockKeyhole = wrap(P.LockKey);
export const LogIn = wrap(P.SignIn);
export const LogOut = wrap(P.SignOut);
export const Menu = wrap(P.List, 'bold');
export const MessageSquare = wrap(P.ChatCircleDots);
export const MessageSquareText = wrap(P.ChatText);
export const Mic = wrap(P.Microphone);
export const MicOff = wrap(P.MicrophoneSlash);
export const PhoneOff = wrap(P.PhoneDisconnect);
export const VideoOn = wrap(P.VideoCamera);
export const VideoOff = wrap(P.VideoCameraSlash);
export const Moon = wrap(P.MoonStars);
export const MoreHorizontal = wrap(P.DotsThree, 'bold');
export const Palette = wrap(P.Palette);
export const PanelLeftClose = wrap(P.SidebarSimple);
export const PanelLeftOpen = wrap(P.SidebarSimple);
export const Pencil = wrap(P.PencilSimple);
export const PencilLine = wrap(P.PencilSimpleLine);
export const Play = wrap(P.Play, 'fill');
export const Plus = wrap(P.Plus, 'bold');
export const RefreshCw = wrap(P.ArrowsClockwise);
export const RotateCcw = wrap(P.ArrowCounterClockwise);
export const Save = wrap(P.FloppyDisk);
export const Search = wrap(P.MagnifyingGlass);
export const Send = wrap(P.PaperPlaneRight);
export const Settings = wrap(P.GearSix);
export const Share2 = wrap(P.ShareNetwork);
export const Shield = wrap(P.ShieldCheck);
export const SlidersHorizontal = wrap(P.SlidersHorizontal);
export const Sparkles = wrap(P.Sparkle);
export const Square = wrap(P.Square);
export const Star = wrap(P.Star);
export const Sun = wrap(P.Sun);
export const Terminal = wrap(P.Terminal);
export const TerminalSquare = wrap(P.TerminalWindow);
export const Trash2 = wrap(P.Trash);
export const Undo2 = wrap(P.ArrowUUpLeft);
export const UploadCloud = wrap(P.CloudArrowUp);
export const User = wrap(P.User);
export const UserPlus = wrap(P.UserPlus);
export const UserRound = wrap(P.UserCircle);
export const Users = wrap(P.UsersThree);
export const Wand2 = wrap(P.MagicWand);
export const X = wrap(P.X, 'bold');
export const Zap = wrap(P.Lightning);

// Extra glyphs for file types and illustrations.
export const FileJsx = wrap(P.FileJsx);
export const FileTsx = wrap(P.FileTsx);
export const FileJs = wrap(P.FileJs);
export const FileTs = wrap(P.FileTs);
export const FileCss = wrap(P.FileCss);
export const FileHtml = wrap(P.FileHtml);
export const FileSvg = wrap(P.FileSvg);
export const FileMd = wrap(P.FileMd);
export const FileImage = wrap(P.FileImage);
export const Package = wrap(P.Package);
export const SquaresFour = wrap(P.SquaresFour);
export const House = wrap(P.House);
export const ShieldCheck = wrap(P.ShieldCheck);
export const Plugs = wrap(P.PlugsConnected);
export const Key = wrap(P.Key);
export const Laptop = wrap(P.Laptop);
export const StopCircle = wrap(P.StopCircle);
export const GithubLogo = wrap(P.GithubLogo);
export const GitBranch = wrap(P.GitBranch);
export const Maximize = wrap(P.CornersOut);
