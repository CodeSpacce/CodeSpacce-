# CodeSpace 🚀

**CodeSpace** is a modern web-based coding platform built with React and TypeScript. It provides a structured frontend environment with authentication pages, a workspace interface, compiler services, and reusable UI components.

## ✨ Overview

CodeSpace is designed to provide a clean and organized coding environment with a modular architecture. The application separates authentication, workspace functionality, API communication, and reusable components to make development and maintenance easier.

## 🛠️ Tech Stack

| Technology | Purpose |
|---|---|
| React | Frontend UI development |
| TypeScript | Type safety and maintainable code |
| Vite | Development server and build tool |
| Tailwind CSS | Styling and responsive layouts |
| React Router DOM | Client-side navigation |
| Lucide React | Icons and UI elements |

## 📂 Project Structure

```text
CodeSpace/
│
├── public/
│
├── src/
│   ├── assets/                 # Static assets
│   │
│   ├── api/                    # API client and endpoints
│   │
│   ├── components/
│   │   ├── ui/                 # Reusable UI components
│   │   └── workspace/          # Workspace components
│   │
│   ├── hooks/                  # Custom React hooks
│   │
│   ├── layouts/                # Application layouts
│   │   └── AuthLayout.tsx
│   │
│   ├── pages/                  # Application pages
│   │   ├── Landing.tsx
│   │   ├── Login.tsx
│   │   ├── Register.tsx
│   │   ├── VerifyOTP.tsx
│   │   ├── Dashboard.tsx
│   │   ├── Workspace.tsx
│   │   └── NotFound.tsx
│   │
│   ├── services/               # Application services
│   │   ├── authService.ts
│   │   └── compilerService.ts
│   │
│   ├── styles/                 # Global and page styles
│   │   ├── global.css
│   │   ├── quarto-otp.css
│   │   └── workspace.css
│   │
│   ├── types/                  # TypeScript type definitions
│   │
│   ├── utils/                  # Helper functions and utilities
│   │
│   ├── App.tsx                 # Main application component
│   └── main.tsx                # Application entry point
│
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
├── vite.config.ts
└── README.md
```

## 📌 Application Routes

| Route | Description |
|---|---|
| `/` | Landing page |
| `/login` | User login |
| `/register` | New user registration |
| `/verify-otp` | OTP verification |
| `/dashboard` | Main dashboard |
| `/workspace` | Coding workspace |

## ⚙️ Getting Started

Follow these steps to run CodeSpace locally.

### 1. Clone the Repository

```bash
git clone <your-repository-url>
```

### 2. Navigate to the Project

```bash
cd CodeSpace
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Start the Development Server

```bash
npm run dev
```

Open the local URL displayed in your terminal to access the application.

## 📦 Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Build the application for production |
| `npm run preview` | Preview the production build |

## 🏗️ Architecture

CodeSpace follows a modular frontend architecture:

- **Pages:** Handle individual application screens.
- **Components:** Provide reusable UI elements.
- **Layouts:** Maintain consistent page structures.
- **Hooks:** Manage reusable React logic.
- **Services:** Handle authentication and compiler-related operations.
- **API:** Organize API clients and endpoint definitions.
- **Types:** Maintain TypeScript interfaces and type definitions.
- **Utils:** Provide reusable helper functions and validation logic.

## 🎨 Development Approach

The project focuses on:

- Modular and reusable component architecture.
- Type-safe development using TypeScript.
- Organized separation of application logic and UI.
- Consistent styling across application pages.
- Maintainable and scalable project structure.

## 📄 License

This project is developed for learning and development purposes.