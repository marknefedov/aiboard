# AIBoard (ResearchAI)

An AI-powered infinite canvas and whiteboard tool built with React, Excalidraw, and Zustand.

## Demo

[![Youtube Video](https://github.com/user-attachments/assets/d179e835-b72b-4982-8896-37e718cf8f95)](https://www.youtube.com/watch?v=ArqY2Ss3dtg)

## Features

- **Infinite Canvas**: Built on top of [Excalidraw](https://excalidraw.com/).
- **AI Integration**: Powered by `@opencode-ai/sdk`.
- **Modern UI**: Styled with Tailwind CSS v4 and Lucide React icons.
- **State Management**: Robust local state handling with Zustand.

## Getting Started

### Prerequisites

- [Bun](https://bun.sh/) (Recommended) or Node.js

### Installation

1. Clone the repository:
   ```bash
   git clone git@github.com:marknefedov/aiboard.git
   cd aiboard
   ```

2. Install dependencies:
   ```bash
   bun install
   ```

3. Start the development server:
   ```bash
   bun run dev
   ```

## Scripts

| Command | Description |
|---|---|
| `bun run dev` | Start Vite dev server with HMR |
| `bun run build` | Type-check and build for production |
| `bun run lint` | Run ESLint |
| `bun run preview` | Preview the production build locally |

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
