import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Sparkles, BrainCircuit, ArrowRight } from "lucide-react";

const fadeUp = {
  initial: { opacity: 0, y: 24 },
  animate: { opacity: 1, y: 0 },
};

const staggerContainer = {
  initial: {},
  animate: {
    transition: { staggerChildren: 0.12 },
  },
};

const AI = () => {
  return (
    <div className="min-h-[75vh] flex flex-col">
      {/* Hero Section */}
      <section className="relative flex-1 flex items-center justify-center overflow-hidden">
        {/* Background Decorations */}
        <div className="absolute top-20 left-10 w-64 h-64 bg-blue-600/10 rounded-full blur-[100px]" />
        <div className="absolute bottom-10 right-10 w-72 h-72 bg-[#F5C518]/5 rounded-full blur-[100px]" />

        <div className="relative z-10 w-full max-w-7xl mx-auto px-6 lg:px-8 py-20 lg:py-28">
          <motion.div
            className="max-w-4xl mx-auto text-center"
            variants={staggerContainer}
            initial="initial"
            animate="animate"
          >
            {/* AI Icon */}
            <motion.div
              variants={fadeUp}
              transition={{ duration: 0.6 }}
              className="flex justify-center mb-8"
            >
              <div className="relative flex items-center justify-center w-24 h-24 rounded-3xl bg-[#1A1A1C] border border-white/10 shadow-2xl">
                <BrainCircuit className="w-12 h-12 text-[#F5C518]" />

                <div className="absolute -top-2 -right-2 flex items-center justify-center w-9 h-9 rounded-full bg-[#F5C518]">
                  <Sparkles className="w-5 h-5 text-[#0E0E10]" />
                </div>
              </div>
            </motion.div>

            {/* Coming Soon Badge */}
            <motion.div
              variants={fadeUp}
              transition={{ duration: 0.6 }}
              className="inline-flex items-center gap-2 px-4 py-2 mb-7 rounded-full border border-[#F5C518]/30 bg-[#F5C518]/10"
            >
              <span className="w-2 h-2 rounded-full bg-[#F5C518] animate-pulse" />
              <span className="text-[#F5C518] text-sm font-medium tracking-wide">
                COMING SOON
              </span>
            </motion.div>

            {/* Heading */}
            <motion.h1
              variants={fadeUp}
              transition={{ duration: 0.6 }}
              className="text-white text-4xl sm:text-5xl lg:text-7xl font-semibold mb-6 leading-tight"
            >
              A smarter way to move{" "}
              <span className="text-[#F5C518]">forward.</span>
            </motion.h1>

            {/* Description */}
            <motion.p
              variants={fadeUp}
              transition={{ duration: 0.6 }}
              className="text-gray-400 text-base sm:text-lg lg:text-xl max-w-2xl mx-auto leading-relaxed mb-10"
            >
              We're working on something exciting. QNDUIT AI is coming to help
              make your career journey and hiring experience smarter, simpler,
              and more efficient.
            </motion.p>

            {/* Launch Announcement Card */}
            <motion.div
              variants={fadeUp}
              transition={{ duration: 0.6 }}
              className="max-w-2xl mx-auto bg-[#1A1A1C] border border-white/10 rounded-3xl p-7 sm:p-10 mb-10"
            >
              <div className="flex flex-col items-center">
                <div className="w-12 h-12 rounded-2xl bg-blue-500/10 flex items-center justify-center mb-5">
                  <Sparkles className="w-6 h-6 text-blue-400" />
                </div>

                <h2 className="text-white text-xl sm:text-2xl font-semibold mb-3">
                  Something better is on the way.
                </h2>

                <p className="text-gray-400 text-sm sm:text-base leading-relaxed max-w-lg">
                  Our AI-powered experience is currently in development. Stay
                  connected as we prepare to bring you smarter tools and new
                  possibilities on QNDUIT.
                </p>
              </div>
            </motion.div>

            {/* Back to Home */}
            <motion.div
              variants={fadeUp}
              transition={{ duration: 0.6 }}
            >
              <Link
                to="/"
                className="inline-flex items-center gap-2 bg-[#F5C518] text-[#0E0E10] px-7 py-3.5 rounded-full font-semibold hover:bg-[#e5b900] transition-all duration-300 group"
              >
                Back to Home
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </Link>
            </motion.div>
          </motion.div>
        </div>
      </section>
    </div>
  );
};

export default AI;